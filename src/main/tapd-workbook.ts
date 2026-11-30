import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { DOMParser } from '@xmldom/xmldom'
import { fromBuffer } from 'yauzl'
import { parseCsv } from '../shared/csv'
import { assertImportDateOrder, decodeTransferFile, importCalendarDate, maxBulkImportTasks, maxBulkTransferBytes, transferredRows } from '../shared/transfer-file'
import type { TaskTransferPreview } from '../shared/transfer-file'
import { tapdItemId, tapdItemUrl, tapdStatusGroup, tapdPriority } from '../shared/tapd'

type Cell = { value: string; numeric?: boolean; formula?: boolean }
type Kind = 'story' | 'bug'
const maxExpanded = 64 * 1024 * 1024
const obj = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function xml(value: Buffer): Document {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(value)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('不支持包含 DTD 的工作簿。')
  let invalid = false
  const doc = new DOMParser({ onError: () => { invalid = true } }).parseFromString(text, 'application/xml')
  if (invalid || !doc.documentElement) throw new Error('工作簿 XML 无效。')
  return doc as unknown as Document
}
const elements = (node: Document | Element, local: string): Element[] => Array.from(node.getElementsByTagName('*')).filter(element => element.localName === local)
const first = (node: Document | Element, local: string) => elements(node, local)[0]
const content = (node: Document | Element, local: string) => first(node, local)?.textContent ?? ''

async function unzip(bytes: Uint8Array): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => fromBuffer(Buffer.from(bytes), { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
    if (error || !zip) { reject(new Error('无法读取 Excel 文件。')); return }
    const result = new Map<string, Buffer>(); let count = 0, expanded = 0, finished = false
    const fail = () => { if (!finished) { finished = true; zip.close(); reject(new Error('Excel 文件无效或超过解压限制。')) } }
    zip.on('error', fail)
    zip.on('entry', entry => {
      const name = entry.fileName
      if (++count > 2000 || name.startsWith('/') || name.split('/').some((part: string) => part === '..') || (entry.generalPurposeBitFlag & 1) || result.has(name) || (expanded += entry.uncompressedSize) > maxExpanded) { fail(); return }
      if (name.endsWith('/')) { zip.readEntry(); return }
      zip.openReadStream(entry, (err, stream) => {
        if (err || !stream) { fail(); return }
        const chunks: Buffer[] = []; let size = 0
        stream.on('error', fail)
        stream.on('data', (chunk: Buffer) => { size += chunk.length; if (size > entry.uncompressedSize || size > maxExpanded) { stream.destroy(); fail() } else chunks.push(chunk) })
        stream.on('end', () => { if (finished) return; result.set(name, Buffer.concat(chunks)); zip.readEntry() })
      })
    })
    zip.on('end', () => { if (!finished) { finished = true; zip.close(); resolve(result) } })
    zip.readEntry()
  }))
}
async function workbook(bytes: Uint8Array): Promise<Cell[][]> {
  const files = await unzip(bytes), book = files.get('xl/workbook.xml'), rels = files.get('xl/_rels/workbook.xml.rels')
  if (!book || !rels) throw new Error('Excel 缺少工作簿结构。')
  const doc = xml(book), sheet = first(doc, 'sheet'), relId = sheet?.getAttribute('r:id')
  const rel = elements(xml(rels), 'Relationship').find(el => el.getAttribute('Id') === relId && el.getAttribute('TargetMode') !== 'External')
  const target = rel?.getAttribute('Target') ?? ''
  const path = target.startsWith('/') ? target.slice(1) : posix.normalize(`xl/${target}`)
  if (!/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path)) throw new Error('Excel 工作表路径无效。')
  const data = files.get(path); if (!data) throw new Error('Excel 工作表不存在。')
  const shared = files.get('xl/sharedStrings.xml')
  const strings = shared ? elements(xml(shared), 'si').map(si => elements(si, 't').map(el => el.textContent ?? '').join('')) : []
  if (strings.length > 200000) throw new Error('Excel 字符串过多。')
  const date1904 = first(doc, 'workbookPr')?.getAttribute('date1904') === '1'
  const rows = elements(xml(data), 'row'); if (rows.length > maxBulkImportTasks + 1) throw new Error('Excel 行数超过限制。')
  return rows.map(row => {
    const cells: Cell[] = []
    for (const cell of elements(row, 'c')) {
      const ref = cell.getAttribute('r') ?? '', col = /^([A-Z]{1,3})[1-9]\d*$/.exec(ref)?.[1]
      if (!col) throw new Error('Excel 单元格坐标无效。')
      const index = [...col].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
      if (index >= 1000 || cells[index]) throw new Error('Excel 列无效或重复。')
      const type = cell.getAttribute('t'), raw = content(cell, 'v')
      let value = type === 'inlineStr' ? elements(cell, 't').map(el => el.textContent ?? '').join('') : type === 's' ? strings[Number(raw)] : raw
      if (typeof value !== 'string') throw new Error('Excel 字符串索引无效。')
      cells[index] = { value, numeric: !type || type === 'n', formula: !!first(cell, 'f') }
    }
    if (date1904) Object.defineProperty(cells, 'date1904', { value: true })
    return cells
  })
}

export async function previewTapdWorkbook(input: unknown): Promise<TaskTransferPreview> {
  if (!obj(input) || !(input.bytes instanceof ArrayBuffer) || !['story', 'bug'].includes(String(input.kind))) throw new Error('导入参数无效。')
  const bytes = new Uint8Array(input.bytes), kind = input.kind as Kind
  if (!bytes.length || bytes.length > maxBulkTransferBytes) throw new Error('文件为空或超过 20 MB。')
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : ''
  if (projectId && !/^[1-9]\d{0,19}$/.test(projectId)) throw new Error('TAPD 项目 ID 无效。')
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const rows: Cell[][] = isZip ? await workbook(bytes) : parseCsv(decodeTransferFile(input.bytes, 'gb18030'), maxBulkImportTasks + 1).map(row => row.map(value => ({ value })))
  const [head = [], ...body] = rows
  const headers = head.map(cell => cell?.value.normalize('NFKC').trim().toLowerCase() ?? '')
  const column = (...names: string[]) => names.map(name => headers.indexOf(name)).find(index => index >= 0) ?? -1
  const title = kind === 'story' ? column('需求标题', '需求名称', '标题', 'name', 'title') : column('缺陷标题', 'bug标题', '缺陷名称', '标题', 'title', 'name')
  if (title < 0) throw new Error('未找到标题列，请选择对应类型的 TAPD 导出文件。')
  const id = column('id', '需求id', '缺陷id', 'bug id', 'story id', '编号', '需求编号', '缺陷编号')
  const link = column('链接', 'url', '详情链接', '访问链接', '工作项链接')
  const desc = column('描述', '详细描述', '需求描述', '缺陷描述', '重现步骤', 'description')
  const status = column('状态', '需求状态', '缺陷状态', 'status')
  const priority = column('优先级', 'priority')
  const start = column('预计开始', '开始日期', 'begin', 'start date')
  const due = column('预计结束', '截止日期', '结束日期', 'due', 'due date')
  const fingerprint = createHash('sha256').update(bytes).digest('hex').slice(0, 24)
  const value = (row: Cell[], index: number) => row[index]?.value.trim() ?? ''
  const date = (row: Cell[], index: number, label: string) => {
    const cell = row[index]; if (!cell?.value) return
    if (cell.numeric && /^\d+(?:\.\d+)?$/.test(cell.value)) {
      const serial = Number(cell.value); if (serial < 1 || serial > 2958465 || (!(row as Cell[] & {date1904?: boolean}).date1904 && Math.floor(serial) === 60)) throw new Error(`${label}无效。`)
      const epoch = (row as Cell[] & {date1904?: boolean}).date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)
      return new Date(epoch + (Math.floor(serial) + (!(row as Cell[] & {date1904?: boolean}).date1904 && serial < 60 ? 1 : 0)) * 86400000).toISOString().slice(0, 10)
    }
    return importCalendarDate(cell.value, label)
  }
  const result = transferredRows(body.filter(row => row.some(cell => cell?.value.trim())), row => {
    if ([title, id, link, desc, status, priority, start, due].some(index => row[index]?.formula)) throw new Error('不支持公式单元格，请先将其转换为值。')
    const href = value(row, link)
    const urlMatch = /^https:\/\/www\.tapd\.cn\/([1-9]\d*)\/(prong\/stories|bugtrace\/bugs)\/view\/(\d{19})\/?(?:[?#].*)?$/i.exec(href)
    if (href && !urlMatch) throw new Error('TAPD 链接格式无效。')
    if (urlMatch && (urlMatch[2].toLowerCase() !== (kind === 'story' ? 'prong/stories' : 'bugtrace/bugs') || projectId && urlMatch[1] !== projectId)) throw new Error('链接类型或项目与导入选项不一致。')
    const cell = row[id], rawId = cell?.value.trim() ?? ''
    if (rawId && cell?.numeric && !urlMatch) throw new Error('Excel 数值 ID 可能已丢失精度；请提供文本 ID 或 TAPD 详情链接。')
    const remoteId = urlMatch?.[3] ?? rawId
    if (remoteId && !/^[1-9]\d{18}$/.test(remoteId)) throw new Error('TAPD ID 必须是完整的 19 位文本。')
    if (urlMatch && rawId && !cell?.numeric && rawId !== remoteId) throw new Error('ID 与 TAPD 链接不一致。')
    const scope = urlMatch?.[1] ?? projectId
    const startDate = date(row, start, '开始日期'), dueDate = date(row, due, '截止日期'); assertImportDateOrder(startDate, dueDate)
    const nativeStatus = value(row, status), group = tapdStatusGroup(nativeStatus)
    const rowNumber = body.indexOf(row) + 2
    return { title: value(row, title), description: [value(row, desc), nativeStatus && !group ? `TAPD 原状态：${nativeStatus}` : ''].filter(Boolean).join('\n\n'), status: group,
      priority: tapdPriority(value(row, priority), kind), startDate, dueDate,
      external: scope && remoteId ? { provider: 'tapd', id: tapdItemId(scope, kind, remoteId), url: tapdItemUrl(scope, kind, remoteId) }
        : { provider: 'tapd-file', id: `${fingerprint}:${kind}:${remoteId || rowNumber}` } }
  }, maxBulkImportTasks)
  return { ...result, source: { name: kind === 'story' ? 'TAPD 需求' : 'TAPD 缺陷', suggestedType: kind === 'story' ? 'feature' : 'bug' } }
}
