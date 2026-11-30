import type { TaskImportItem } from './project.js'

export const maxImportTasks = 200
export const maxTransferBytes = 4 * 1024 * 1024
export const maxBulkImportTasks = 5_000
export const maxBulkTransferBytes = 20 * 1024 * 1024

export type TaskTransferItem = TaskImportItem & { sourceGroupId?: string }

export interface TaskTransferPreview {
  items: TaskTransferItem[]
  errors: string[]
  source?: {
    name: string
    groups?: { id: string; name: string; total: number; status?: string }[]
    skippedArchived?: number
    suggestedType?: 'task' | 'bug' | 'feature'
  }
}

export function transferredRows<T>(
  rows: T[], prepare: (value: T, index: number) => TaskTransferItem, maximum = maxImportTasks,
): TaskTransferPreview {
  if (!rows.length) throw new Error('文件中没有任务。')
  if (rows.length > maximum) throw new Error(`每份文件最多支持 ${maximum} 个任务。请拆分文件。`)
  const items: TaskTransferItem[] = []
  const errors: string[] = []
  rows.forEach((row, index) => {
    try {
      const item = prepare(row, index)
      if (!item.title.trim() || item.title.length > 200 || item.title.includes('\0')) throw new Error('标题为空或超过 200 个字符。')
      if (item.description.length > 24_000 || item.description.includes('\0')) throw new Error('描述不合法或超过 24,000 个字符。')
      items.push(item)
    } catch (error) {
      errors.push(`第 ${index + 1} 条任务：${error instanceof Error ? error.message : '格式无效。'}`)
    }
  })
  return { items, errors }
}

export function importedTaskStatus(status: string) {
  const value = status.trim().toLowerCase()
  if (['done', 'resolved', 'closed', '已完成', '完成', '已解决', '已关闭'].includes(value)) return 'done'
  if (['in progress', 'working', '进行中', 'review', 'in review', '审核中', '待审核'].includes(value)) return 'doing'
  if (['to do', 'todo', 'open', '待办', '开放', '待开始'].includes(value)) return 'todo'
  if (['backlog', '待规划'].includes(value)) return 'backlog'
  if (['triage', '待分拣'].includes(value)) return 'triage'
  if (['canceled', 'cancelled', '已取消'].includes(value)) return 'canceled'
  if (['duplicate', 'duplicated', '重复'].includes(value)) return 'duplicate'
  return undefined
}

export function importCalendarDate(value: string, field: string): string | undefined {
  if (!value || /^0000-00-00(?:\s|$)/.test(value)) return
  const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value)
  if (!parts) throw new Error(`${field}格式无效。`)
  const date = `${parts[1]}-${parts[2].padStart(2, '0')}-${parts[3].padStart(2, '0')}`
  const day = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(+day) || !day.toISOString().startsWith(date)) throw new Error(`${field}格式无效。`)
  return date
}

export function assertImportDateOrder(start?: string, due?: string): void {
  if (start && due && start > due) throw new Error('开始日期晚于截止日期。')
}

export function decodeTransferFile(data: ArrayBuffer, legacyEncoding?: 'gb18030'): string {
  const bytes = new Uint8Array(data)
  if (legacyEncoding) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch {
    if (legacyEncoding) {
      try { return new TextDecoder(legacyEncoding, { fatal: true }).decode(bytes) }
      catch { /* Report the supported encoding below. */ }
    }
    throw new Error(legacyEncoding ? '无法读取文件编码。请选择 UTF-8 或 GB18030 的 CSV。' : '无法读取文件编码。请选择 UTF-8 文件。')
  }
}

export function transferBatches(items: TaskImportItem[]): TaskImportItem[][] {
  const batches: TaskImportItem[][] = []
  const encoder = new TextEncoder()
  let batch: TaskImportItem[] = []
  let bytes = 2
  for (const item of items) {
    const itemBytes = encoder.encode(JSON.stringify(item)).length + 1
    if (itemBytes + 2 > maxTransferBytes) throw new Error('单条任务超过导入请求的大小限制。')
    if (batch.length >= maxImportTasks || bytes + itemBytes > maxTransferBytes) {
      batches.push(batch)
      batch = []
      bytes = 2
    }
    batch.push(item)
    bytes += itemBytes
  }
  if (batch.length) batches.push(batch)
  return batches
}
