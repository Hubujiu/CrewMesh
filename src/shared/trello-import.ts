import { assertImportDateOrder, importCalendarDate, importedTaskStatus, maxBulkImportTasks, transferredRows } from './transfer-file.js'
import type { TaskTransferPreview } from './transfer-file.js'

const trelloId = /^[a-f0-9]{24}$/i
const record = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined
const valueText = (value: unknown) => typeof value === 'string' ? value : ''
const inlineText = (value: string) => value.trim().replace(/[\r\n]+/g, ' ').replace(/[\\`*_[\]<>]/g, '\\$&')

function trelloCardLink(value: string): string | undefined {
  if (!value) return
  let link: URL
  try { link = new URL(value) } catch { throw new Error('Trello 卡片链接无效。') }
  const code = /^\/c\/([A-Za-z0-9]{8})(?:\/|$)/.exec(link.pathname)?.[1]
  if (link.protocol !== 'https:' || !['trello.com', 'www.trello.com'].includes(link.hostname) ||
      link.username || link.password || link.port || !code) {
    throw new Error('Trello 卡片链接无效。')
  }
  return `https://trello.com/c/${code}`
}

function trelloChecklistNotes(value: unknown) {
  const notes = new Map<string, string[]>()
  if (!Array.isArray(value)) return notes
  for (const row of value) {
    const list = record(row)
    if (!list || typeof list.idCard !== 'string' || !Array.isArray(list.checkItems)) continue
    const items = list.checkItems.flatMap(entry => {
      const item = record(entry)
      const name = inlineText(valueText(item?.name))
      return name ? [`- [${item?.state === 'complete' ? 'x' : ' '}] ${name}`] : []
    })
    if (!items.length) continue
    const name = inlineText(valueText(list.name)) || '检查单'
    const id = list.idCard.toLowerCase()
    const current = notes.get(id) ?? []
    current.push(`**${name}**\n\n${items.join('\n')}`)
    notes.set(id, current)
  }
  return notes
}

export function parseTrelloBoard(source: string): TaskTransferPreview {
  let board: Record<string, unknown> | undefined
  try { board = record(JSON.parse(source.replace(/^\uFEFF/, ''))) } catch { throw new Error('无法读取 Trello JSON。请使用看板的 JSON 导出文件。') }
  if (!board || !trelloId.test(valueText(board.id)) || !Array.isArray(board.lists) || !Array.isArray(board.cards)) {
    throw new Error('无法识别 Trello 看板导出文件。')
  }
  const name = valueText(board.name).trim() || 'Trello 看板'
  const sourceLists = new Map(board.lists.flatMap(row => {
    const list = record(row)
    const id = valueText(list?.id).toLowerCase()
    return trelloId.test(id) && list ? [[id, { name: valueText(list.name).trim() || '未命名列表', closed: list.closed === true }] as const] : []
  }))
  const checklists = trelloChecklistNotes(board.checklists)
  const boardLabels = new Map((Array.isArray(board.labels) ? board.labels : []).flatMap(row => {
    const label = record(row)
    return label && typeof label.id === 'string' ? [[label.id, label] as const] : []
  }))
  const cards = board.cards.map(record)
  const active = cards.filter(card => card?.closed !== true && !sourceLists.get(valueText(card?.idList).toLowerCase())?.closed)
  const ids = new Set<string>()
  const preview = active.length ? transferredRows(active, card => {
    const id = valueText(card?.id).toLowerCase()
    if (!card || !trelloId.test(id)) throw new Error('Trello 卡片标识缺失或无效。')
    if (ids.has(id)) throw new Error('同一个 Trello 卡片在文件中重复出现。')
    ids.add(id)
    const groupId = valueText(card.idList).toLowerCase()
    if (!trelloId.test(groupId)) throw new Error('Trello 卡片缺少有效的列表标识。')
    const listName = sourceLists.get(groupId)?.name ?? '未命名列表'
    const url = trelloCardLink(valueText(card.shortUrl).trim() || valueText(card.url).trim())
    const labelsOnCard = Array.isArray(card.labels) && card.labels.length ? card.labels
      : Array.isArray(card.idLabels) ? card.idLabels.map(id => boardLabels.get(id)) : []
    const labels = [...new Set(labelsOnCard.map(label => {
      const item = record(label)
      return inlineText(valueText(item?.name) || valueText(item?.color))
    }).filter(Boolean))]
    const startDate = importCalendarDate(valueText(card.start), '开始日期')
    const dueDate = importCalendarDate(valueText(card.due), '截止日期')
    assertImportDateOrder(startDate, dueDate)
    return {
      title: valueText(card.name).trim(),
      description: [valueText(card.desc), `**Trello 列表** ${inlineText(listName)}`, labels.length && `**Trello 标签** ${labels.join('、')}`,
        ...(checklists.get(id) ?? [])].filter(Boolean).join('\n\n'),
      external: { provider: 'trello', id, url }, startDate, dueDate,
      status: importedTaskStatus(listName), sourceGroupId: groupId,
    }
  }, maxBulkImportTasks) : { items: [], errors: [] }
  const counts = new Map<string, number>()
  for (const item of preview.items) if (item.sourceGroupId) counts.set(item.sourceGroupId, (counts.get(item.sourceGroupId) ?? 0) + 1)
  const groups = [...counts].map(([id, total]) => {
    const label = sourceLists.get(id)?.name ?? '未命名列表'
    return { id, name: label, total, status: importedTaskStatus(label) }
  })
  return { ...preview, source: { name, groups, skippedArchived: cards.length - active.length } }
}
