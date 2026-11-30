import { parseCsv } from './csv.js'
import type { TaskPriority } from './project.js'
import { assertImportDateOrder, importCalendarDate, importedTaskStatus, maxBulkImportTasks, transferredRows } from './transfer-file.js'
import type { TaskTransferPreview } from './transfer-file.js'

const kinds = [
  { id: 'task', name: '任务', title: ['任务名称', '任务标题', 'task name'],
    key: ['任务编号', 'task id'], description: ['任务描述', 'task description'], status: ['任务状态', 'task status'] },
  { id: 'bug', name: '缺陷', title: ['bug标题', '缺陷标题', 'bug title'],
    key: ['bug编号', '缺陷编号', 'bug id'], description: ['重现步骤', '复现步骤', 'steps to reproduce', 'steps'], status: ['bug状态', '缺陷状态', 'bug status'] },
  { id: 'feature', name: '需求', title: ['需求名称', '需求标题', '需求名', 'story name', 'story title'],
    key: ['需求编号', 'story id'], description: ['需求描述', 'story description', 'specification'], status: ['需求状态', '当前状态', 'story status'] },
] as const
const priorities: Record<string, TaskPriority> = { '1': 'urgent', '2': 'high', '3': 'medium', '4': 'low' }
const states: Record<string, string> = {
  wait: 'todo', 未开始: 'todo', active: 'todo', 激活: 'todo', '已激活': 'todo', 待确认: 'todo',
  doing: 'doing', developing: 'doing', 研发中: 'doing', 测试中: 'doing', pause: 'backlog', 已暂停: 'backlog',
  draft: 'backlog', 草稿: 'backlog', cancel: 'canceled', 取消: 'canceled', accepted: 'done', 已验收: 'done',
}

function normalizeNamespace(namespace: string) {
  const value = namespace.normalize('NFKC').trim().toLowerCase()
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(value)) {
    throw new Error('填写禅道来源标识，最多 64 个字母、数字、空格或 . _ -。')
  }
  return value
}

export function parseZenTaoCsv(source: string, namespace: string): TaskTransferPreview {
  const identity = normalizeNamespace(namespace)
  const [head = [], ...rows] = parseCsv(source, maxBulkImportTasks + 1)
  const headers = head.map(value => value.normalize('NFKC').trim().toLowerCase())
  const column = (...names: string[]) => names.map(name => headers.indexOf(name)).find(index => index >= 0) ?? -1
  const matching = kinds.filter(kind => column(...kind.title) >= 0)
  if (matching.length !== 1) throw new Error('请使用禅道单类导出的 CSV，并保留任务名称、Bug 标题或需求名称列。')
  const kind = matching[0]
  const title = column(...kind.title)
  const id = column(...kind.key, '编号', 'id')
  if (id < 0) throw new Error('禅道 CSV 需要编号列，以便重复导入时识别记录。')
  const description = column(...kind.description, '描述', 'description')
  const status = column(...kind.status, '状态', 'status')
  const priority = column('优先级', 'priority', 'pri')
  const start = column('预计开始', '预计开始日期', '计划开始日期', '开始日期', 'est. start', 'estimated start')
  const due = column('截止日期', '截止', '预计完成日期', 'deadline', 'due date')
  const criteria = column('验收标准', 'acceptance criteria', 'verification')
  const preview = transferredRows(rows.filter(row => row.some(value => value.trim())), row => {
    const code = /^#?0*([1-9][0-9]{0,17})$/.exec(row[id]?.trim() ?? '')?.[1]
    if (!code) throw new Error('禅道编号缺失或无效。')
    const nativeStatus = row[status]?.trim() ?? ''
    const statusKey = nativeStatus.toLowerCase()
    const group = (Object.hasOwn(states, statusKey) ? states[statusKey] : importedTaskStatus(nativeStatus))
    const level = row[priority]?.trim() ?? ''
    const startDate = importCalendarDate(row[start]?.trim() ?? '', '预计开始日期')
    const dueDate = importCalendarDate(row[due]?.trim() ?? '', '截止日期')
    assertImportDateOrder(startDate, dueDate)
    return {
      title: row[title]?.trim() ?? '',
      description: [row[description], row[criteria]?.trim() && `**验收标准**\n\n${row[criteria]}`,
        nativeStatus && !group && `禅道原状态 ${nativeStatus}`].filter(Boolean).join('\n\n'),
      status: group, priority: Object.hasOwn(priorities, level) ? priorities[level] : undefined, startDate, dueDate,
      external: { provider: 'zentao', id: `${identity}/${kind.id}/${code}` },
    }
  }, maxBulkImportTasks)
  return { ...preview, source: { name: `禅道${kind.name} · ${namespace.trim()}`, suggestedType: kind.id } }
}
