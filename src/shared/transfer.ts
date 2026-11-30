import { formatCsv, parseCsv } from './csv.js'
import { taskPriorities } from './project.js'
import type { TaskPriority } from './project.js'
import { maxImportTasks, importedTaskStatus, transferredRows } from './transfer-file.js'
import type { TaskTransferItem, TaskTransferPreview } from './transfer-file.js'
import { parseTrelloBoard } from './trello-import.js'
import { parseZenTaoCsv } from './zentao-import.js'

export { maxImportTasks, maxTransferBytes, maxBulkImportTasks, maxBulkTransferBytes, decodeTransferFile, transferBatches } from './transfer-file.js'
export type { TaskTransferItem, TaskTransferPreview } from './transfer-file.js'

interface Adapter {
  id: string
  label: string
  accept: string
  help: string
  bulk?: true
  legacyEncoding?: 'gb18030'
  namespace?: true
  parse: (source: string, namespace?: string) => TaskTransferPreview
}

function parseJira(source: string) {
  const [header = [], ...rows] = parseCsv(source, maxImportTasks + 1)
  const names = header.map(value => value.trim().toLowerCase())
  const column = (...labels: string[]) => labels.map(name => names.indexOf(name)).find(index => index >= 0) ?? -1
  const title = column('summary', '摘要', '概要')
  const key = column('work item key', 'issue key', '事务键值', '工作项键', '工作项键值', '问题关键字')
  const uid = column('work item id', 'issue id', '工作项 id')
  const desc = column('description', '描述')
  const status = column('status', '状态')
  const priority = column('priority', '优先级')
  if (title < 0 || (key < 0 && uid < 0)) throw new Error('Jira CSV 需要 Summary 和 Issue key（或 Issue id）列。')
  return transferredRows(rows, row => {
    const id = (row[key]?.trim() || row[uid]?.trim() || '').toUpperCase()
    if (!/^[A-Z0-9][A-Z0-9_-]{0,119}$/.test(id)) throw new Error('Jira 工作项标识缺失或无效。')
    const level = (row[priority] ?? '').trim().toLowerCase()
    const priorities: Record<string, TaskPriority> = {
      highest: 'urgent', urgent: 'urgent', blocker: 'urgent', high: 'high', medium: 'medium', low: 'low', lowest: 'lowest',
      紧急: 'urgent', 高: 'high', 中: 'medium', 低: 'low', 最低: 'lowest',
    }
    return {
      title: row[title]?.trim() ?? '',
      description: row[desc] ?? '',
      status: importedTaskStatus(row[status] ?? ''),
      priority: Object.hasOwn(priorities, level) ? priorities[level] : undefined,
      external: { provider: 'jira', id },
    }
  })
}

// Linear's CSV export uses stable issue identifiers, allowing repeated imports to skip duplicates.
function parseLinear(source: string) {
  const [header = [], ...rows] = parseCsv(source, maxImportTasks + 1)
  const names = header.map(value => value.trim().toLowerCase())
  const column = (...labels: string[]) => labels.map(name => names.indexOf(name)).find(index => index >= 0) ?? -1
  const identifier = column('identifier', 'issue identifier')
  const title = column('title')
  const description = column('description')
  const status = column('status')
  const priority = column('priority')
  const url = column('url')
  if (identifier < 0 || title < 0) throw new Error('Linear CSV 需要 Identifier 和 Title 列。')
  return transferredRows(rows, row => {
    const id = (row[identifier] ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9][A-Z0-9_-]{0,119}$/.test(id)) throw new Error('Linear 工作项标识缺失或无效。')
    const link = (row[url] ?? '').trim()
    if (link) {
      let parsed: URL
      try { parsed = new URL(link) } catch { throw new Error('Linear 链接格式无效。') }
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'linear.app' || parsed.username || parsed.password) throw new Error('Linear 链接格式无效。')
    }
    const level = (row[priority] ?? '').trim().toLowerCase()
    const priorities: Record<string, TaskPriority> = { urgent: 'urgent', high: 'high', medium: 'medium', low: 'low', '1': 'urgent', '2': 'high', '3': 'medium', '4': 'low' }
    return { title: row[title]?.trim() ?? '', description: row[description] ?? '', status: importedTaskStatus(row[status] ?? ''),
      priority: Object.hasOwn(priorities, level) ? priorities[level] : undefined,
      external: { provider: 'linear', id, ...(link ? { url: link } : {}) } }
  })
}

function parseNative(source: string) {
  const parsed = JSON.parse(source.replace(/^\uFEFF/, ''))
  if (parsed?.format !== 'crewmesh-tasks' || parsed?.version !== 1 || !Array.isArray(parsed.tasks)) throw new Error('无法识别 CrewMesh 任务文件。')
  return transferredRows(parsed.tasks, (task: unknown) => {
    if (!task || typeof task !== 'object' || !('title' in task) || typeof task.title !== 'string' ||
      !('description' in task) || typeof task.description !== 'string' || !('id' in task) || typeof task.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,120}$/.test(task.id)) throw new Error('任务格式无效。')
    const external = 'external' in task ? task.external : undefined
    if (external !== undefined && (!external || typeof external !== 'object' ||
      !('provider' in external) || typeof external.provider !== 'string' || !external.provider.trim() || external.provider.length > 48 ||
      !('id' in external) || typeof external.id !== 'string' || !external.id.trim() || external.id.length > 240)) throw new Error('外部工作项标识无效。')
    const ref = external as TaskTransferItem['external']
    const priority = 'priority' in task && typeof task.priority === 'string' && Object.hasOwn(taskPriorities, task.priority) ? task.priority as TaskPriority : undefined
    const startDate = 'startDate' in task && typeof task.startDate === 'string' ? task.startDate : undefined
    const dueDate = 'dueDate' in task && typeof task.dueDate === 'string' ? task.dueDate : undefined
    const url = ref?.url
    if (url !== undefined) {
      if (typeof url !== 'string' || url.length > 2048) throw new Error('外部链接格式无效。')
      const parsedUrl = new URL(url)
      if (!['https:', 'http:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) throw new Error('外部链接格式无效。')
    }
    return {
      title: task.title,
      description: task.description,
      status: 'status' in task && typeof task.status === 'string' ? task.status : undefined,
      external: ref ? { provider: ref.provider, id: ref.id, url } : { provider: 'crewmesh', id: task.id },
      priority, startDate, dueDate,
    }
  })
}

export const transferAdapters: Adapter[] = [
  { id: 'jira', label: 'Jira CSV', accept: '.csv', help: '在 Jira 中导出 CSV。请包含摘要、工作项键、描述及状态列。', parse: parseJira },
  { id: 'linear', label: 'Linear CSV', accept: '.csv', help: '使用 Linear 导出的 CSV，包含 Identifier 和 Title 列。', parse: parseLinear },
  { id: 'native', label: 'CrewMesh JSON', accept: '.json', help: '使用从 CrewMesh 导出的任务文件。', parse: parseNative },
  { id: 'trello', label: 'Trello JSON', accept: '.json', bulk: true,
    help: '在 Trello 看板菜单导出 JSON。导入开放卡片，可将每个列表映射到目标任务状态。', parse: parseTrelloBoard },
  { id: 'zentao', label: '禅道 CSV', accept: '.csv', bulk: true, namespace: true, legacyEncoding: 'gb18030',
    help: '导出单类任务、缺陷或需求的 CSV，并保留编号与名称列。',
    parse: (source, identity) => parseZenTaoCsv(source, identity ?? '') },
]

export function exportTaskFile(tasks: (TaskTransferItem & { id: string })[]) {
  return JSON.stringify({
    format: 'crewmesh-tasks', version: 1,
    tasks: tasks.map(({ id, title, description, status, external, priority, startDate, dueDate }) =>
      ({ id, title, description, status, external, priority, startDate, dueDate })),
  }, null, 2)
}

export function exportTaskCsv(tasks: (TaskTransferItem & { key: string })[]) {
  const rows = [['Issue key', 'Summary', 'Description', 'Status', 'Priority', 'Due date']]
  const states: Record<string, string> = { triage: 'Triage', backlog: 'Backlog', todo: 'To Do', doing: 'In Progress', done: 'Done', canceled: 'Canceled', duplicate: 'Duplicate' }
  for (const task of tasks) {
    rows.push([task.external?.provider === 'jira' ? task.external.id : task.key, task.title, task.description,
      task.status ? (Object.hasOwn(states, task.status) ? states[task.status] : task.status) : '', task.priority ?? '', task.dueDate ?? ''])
  }
  return '\uFEFF' + formatCsv(rows.map(row => row.map(value => /^[\u0000-\u0020]*[=+@-]|^[\r\t]/.test(value) ? "'" + value : value)))
}
