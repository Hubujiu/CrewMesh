import { FeedbackNotice } from './Feedback'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import './document-directory.css'
import './document-history.css'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { Select } from './ui-kit/Select'
import { markdownTableComponents } from './ui-kit/MarkdownTable'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, ChevronDown, Library, Copy, Download, Ellipsis, FileText, Folder, FolderInput, History, ListPlus, MoveHorizontal, Pencil, Plus, Search, Table2, Braces, Trash2, Upload } from './ui-kit/icons'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { documentCollectionNameLimit, documentImportDepthLimit, documentImportFileLimit, documentImportTotalLimit, documentLimit } from '../../shared/documents'
import type { CsvPresentation, DocumentCommand, DocumentFormat, DocumentSummary, DocumentTreeStamp, DocumentVersion, OpenDocument } from '../../shared/documents'
import { createSearchMatcher } from '../../shared/document-search'
import { formatCsv, parseCsv } from '../../shared/csv'
import { formatDocumentDeepLink, parseWorkspaceDeepLink } from '../../shared/task-deep-link'
import type { WorkspaceDeepLink } from '../../shared/task-deep-link'
import { adjustSheetPresentation, adjustSheetReferences, evaluateSheet } from '../../shared/spreadsheet'
import { Modal } from './Modal'
import { DocumentSearchDialog } from './DocumentSearchDialog'
import { DocumentSpreadsheet, editableSheetColumns, editableSheetRows } from './DocumentSpreadsheet'
import { MarkdownEditor, remarkUnderline } from './MarkdownEditor'
import { ResourceForwardDialog } from './ResourceForwardDialog'
import { TaskDetails, TaskForm } from './TaskDetails'
import type { RunTask } from './TaskAgentActions'
import type { AgentTaskDraftSubmission } from './AgentTaskDraft'
import type { ProjectTask } from '../../shared/project'
import type { Chord, SendKey } from '../../shared/shortcuts'
import type { ProjectMutation } from './project-ui'
import { spaceWritable } from './project-ui'
import { formatError, useWorkspaceAction } from './workspace-ui'

const formats: Record<DocumentFormat, readonly [string, string]> = {
  markdown: ['Markdown', 'Markdown'],
  text: ['纯文本', 'Plain text'],
  csv: ['表格（CSV）', 'Spreadsheet (CSV)'],
  folder: ['文件夹', 'Folder'],
}
const documentIcons = { markdown: FileText, text: Braces, csv: Table2, folder: Folder } satisfies Record<DocumentFormat, typeof FileText>
type DocumentDraft = Pick<OpenDocument, 'title' | 'content' | 'csvPresentation'> & (
  { kind: 'document' } | { kind: 'spreadsheet'; baseRevision: number; baseContent: string }
)
type CollectionEditor = { kind: 'create'; name: string; spaceId?: string } | { kind: 'rename'; name: string; id: string; spaceId: string }

interface Props {
  api: AssistantApi
  snapshot: Snapshot
  spaceId?: string
  documentId: string | null
  collectionId?: string
  onSelect: (id: string | null, collectionId?: string) => void
  useInChat: (document: OpenDocument) => void
  openTask: (id: string, spaceId?: string) => void
  taskId?: string
  openDocumentTask: (id: string) => void
  closeDocumentTask: () => void
  openDocument: (id: string) => void
  openTaskChat: (id: string) => void
  newTaskChat: (task: ProjectTask, agentId: string) => void
  runTask: RunTask
  sendKey: SendKey
  branchShortcut?: Chord
  openTaskLink: (href: string) => void
  openMoveTask: (id: string) => void
  draftTaskWithAgent: (spaceId: string, request: AgentTaskDraftSubmission, document: OpenDocument) => Promise<void>
  openLibrary: (spaceId: string | null, target?: { documentId?: string; collectionId?: string }) => void
  openWorkspaceLink: (link: WorkspaceDeepLink) => void
  onDraftStateChange?: (documentId: string | undefined) => void
}

function stampTree(id: string, records: DocumentSummary[]): DocumentTreeStamp[] {
  const byId = new Map(records.map(record => [record.id, record]))
  const children = new Map<string, string[]>()
  for (const record of records) if (record.parentId) {
    const siblings = children.get(record.parentId) ?? []
    siblings.push(record.id)
    children.set(record.parentId, siblings)
  }
  const ids = new Set([id])
  const stamps: DocumentTreeStamp[] = []
  for (const id of ids) {
    const record = byId.get(id)
    if (!record) continue
    const { revision, updatedAt, parentId, spaceId, collectionId } = record
    stamps.push({ id, revision, updatedAt, parentId, spaceId, collectionId })
    for (const child of children.get(id) ?? []) ids.add(child)
  }
  return stamps
}

type DocumentLinkAction = (record: DocumentSummary, trigger: HTMLButtonElement | null) => void

function canLinkDocument(record?: DocumentSummary) {
  return !!record?.spaceId && record.canEdit && record.format !== 'folder'
}

function DocumentTreeMenu({ record, createChild, uploadChild, uploadFolder, action, canCopy, linkToTask }: {
  record: DocumentSummary; createChild?: (id: string, format?: DocumentFormat) => void; uploadChild?: (id: string) => void; uploadFolder?: (id: string) => void
  action: (kind: 'rename' | 'copy' | 'move' | 'delete', record: DocumentSummary) => void; canCopy: boolean
  linkToTask?: DocumentLinkAction
}) {
  const { t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const transferFocus = useRef(false)
  return <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
    <DropdownMenuTrigger asChild><Button ref={trigger} type="button" className="icon-button document-tree-menu-trigger" aria-label={t(`${record.title}的操作`, `Actions for ${record.title}`)} title={t('目录操作', 'Directory actions')}><Ellipsis size={15} /></Button></DropdownMenuTrigger>
    <DropdownMenuContent className="document-tree-menu" align="start" sideOffset={4} aria-label={t(`${record.title}的目录操作`, `Directory actions for ${record.title}`)}
      onCloseAutoFocus={event => { if (transferFocus.current) { event.preventDefault(); transferFocus.current = false } }}>
      {linkToTask && canLinkDocument(record) && <>
        <DropdownMenuItem onSelect={() => { transferFocus.current = true; linkToTask(record, trigger.current) }}><ListPlus size={15} aria-hidden="true" />{t('添加到任务', 'Add to task')}</DropdownMenuItem>
        <DropdownMenuSeparator />
      </>}
      {record.canEdit && (record.format === 'folder' || record.format === 'markdown') && <>
        <DropdownMenuItem onSelect={() => { transferFocus.current = true; createChild?.(record.id) }}>{t('新建下级文档', 'New child document')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => uploadChild?.(record.id)}>{t('上传下级文档', 'Upload child document')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => uploadFolder?.(record.id)}>{t('上传下级文件夹', 'Upload child folder')}</DropdownMenuItem></>}
      {record.canEdit && <DropdownMenuItem onSelect={() => { transferFocus.current = true; action('rename', record) }}>{t('重命名', 'Rename')}</DropdownMenuItem>}
      <DropdownMenuItem disabled={!canCopy} onSelect={() => action('copy', record)}>{t('复制内部链接', 'Copy internal link')}</DropdownMenuItem>
      {record.canEdit && <><DropdownMenuItem onSelect={() => { transferFocus.current = true; action('move', record) }}>{t('移动到', 'Move to')}</DropdownMenuItem>
        <DropdownMenuItem className="team-danger" onSelect={() => { transferFocus.current = true; action('delete', record) }}>{t('删除', 'Delete')}</DropdownMenuItem></>}
    </DropdownMenuContent>
  </DropdownMenu>
}

function DocumentTreeAdd({ record, createChild, uploadChild, uploadFolder }: {
  record: DocumentSummary; createChild?: (id: string, format?: DocumentFormat) => void
  uploadChild?: (id: string) => void; uploadFolder?: (id: string) => void
}) {
  const { t } = useUiLanguage()
  const transfer = useRef(false)
  return <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" className="icon-button document-tree-add-trigger" aria-label={t(`在 ${record.title} 下添加`, `Add under ${record.title}`)} title={t('添加下级内容', 'Add child')}><Plus size={15}/></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" hideWhenDetached aria-label={t(`${record.title}的添加菜单`, `Add menu for ${record.title}`)} onCloseAutoFocus={event => { if (transfer.current) event.preventDefault(); transfer.current = false }}>
      <DropdownMenuItem onSelect={() => { transfer.current = true; createChild?.(record.id, 'markdown') }}><FileText size={15}/>{t('新建 Markdown 文档', 'New Markdown document')}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => { transfer.current = true; createChild?.(record.id, 'csv') }}><Table2 size={15}/>{t('新建 CSV 表格', 'New CSV spreadsheet')}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => { transfer.current = true; createChild?.(record.id, 'folder') }}><Folder size={15}/>{t('新建文件夹', 'New folder')}</DropdownMenuItem>
      <DropdownMenuSeparator/><DropdownMenuSub><DropdownMenuSubTrigger><Upload size={15}/>{t('上传和导入', 'Upload and import')}</DropdownMenuSubTrigger><DropdownMenuSubContent>
        <DropdownMenuItem onSelect={() => uploadChild?.(record.id)}>{t('上传文件', 'Upload file')}</DropdownMenuItem><DropdownMenuItem onSelect={() => uploadFolder?.(record.id)}>{t('上传文件夹', 'Upload folder')}</DropdownMenuItem>
      </DropdownMenuSubContent></DropdownMenuSub>
    </DropdownMenuContent></DropdownMenu>
}

function DocumentTree({ records, selectedId, select, createChild, uploadChild, uploadFolder, action, canCopy, linkToTask }: {
  records: DocumentSummary[]; selectedId: string | null; select: (id: string) => void; canCopy?: boolean
  createChild?: (id: string, format?: DocumentFormat) => void; uploadChild?: (id: string) => void; uploadFolder?: (id: string) => void; action?: (kind: 'rename' | 'copy' | 'move' | 'delete', record: DocumentSummary) => void
  linkToTask?: DocumentLinkAction
}) {
  const visibleIds = new Set(records.map(record => record.id))
  const children = new Map<string | undefined, DocumentSummary[]>()
  for (const record of records) {
    const parent = record.parentId && visibleIds.has(record.parentId) ? record.parentId : undefined
    const siblings = children.get(parent) ?? []
    siblings.push(record)
    children.set(parent, siblings)
  }
  function level(parentId?: string) {
    const nodes = children.get(parentId)
    return nodes && <ul>{nodes.map(record => {
      const Icon = documentIcons[record.format] ?? FileText
      return <li key={record.id}>
        <div className="document-tree-row"><Button type="button" className="home-nav-item" aria-current={record.id === selectedId ? 'page' : undefined} onClick={() => select(record.id)}>
          <Icon size={15} aria-hidden="true" /><span>{record.title}</span>
        </Button>{record.canEdit && createChild && (record.format === 'folder' || record.format === 'markdown') && <DocumentTreeAdd record={record} createChild={createChild} uploadChild={uploadChild} uploadFolder={uploadFolder} />}
          {action && <DocumentTreeMenu record={record} canCopy={!!canCopy} createChild={createChild} uploadChild={uploadChild} uploadFolder={uploadFolder} action={action} linkToTask={linkToTask} />}
        </div>
        {level(record.id)}
      </li>
    })}</ul>
  }
  return <div className="product-document-tree">{level()}</div>
}

function DocumentDirectory({ title, records, empty, collection, open, create, uploadFile, uploadFolder, writable, pending }: {
  title: string; records: DocumentSummary[]; empty: boolean; collection: boolean; open: (id: string) => void
  create: () => void; uploadFile: () => void; uploadFolder: () => void; writable: boolean; pending: boolean
}) {
  const { language, t } = useUiLanguage()
  const dateLabel = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
  const transferFocus = useRef(false)
  const add = t('新建文档', 'New document')
  const upload = t('上传文件', 'Upload file')
  return <div className="document-directory">
    <header className="document-directory-heading">
      <h2><Folder size={20} aria-hidden="true" />{title}</h2>
      {writable && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" disabled={pending}><Plus size={15} aria-hidden="true" />{t('快速添加', 'Quick add')}</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={event => {
          if (transferFocus.current) { event.preventDefault(); transferFocus.current = false }
        }}>
          <DropdownMenuItem onSelect={() => { transferFocus.current = true; create() }}><FileText size={15} aria-hidden="true" />{add}</DropdownMenuItem>
          <DropdownMenuItem onSelect={uploadFile}><Upload size={15} aria-hidden="true" />{upload}</DropdownMenuItem>
          <DropdownMenuItem onSelect={uploadFolder}><FolderInput size={15} aria-hidden="true" />{t('上传文件夹', 'Upload folder')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </header>
    {records.length > 0 ? <Table className="document-directory-table" aria-label={t('文档目录', 'Document directory')}>
      <TableHeader><TableRow>
        <TableHead scope="col">{t('名称', 'Name')}<small>{t(`（${records.length} 项）`, ` (${records.length})`)}</small></TableHead>
        <TableHead scope="col">{t('更新人', 'Updated by')}</TableHead>
        <TableHead scope="col">{t('更新时间', 'Last updated')}</TableHead>
      </TableRow></TableHeader>
      <TableBody>{[...records].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, language)).map(record => {
        const Icon = documentIcons[record.format] ?? FileText
        const date = new Date(record.updatedAt)
        return <TableRow key={record.id}>
          <TableCell><Button type="button" variant="ghost" className="document-directory-open" onClick={() => open(record.id)}><Icon size={16} aria-hidden="true" /><span>{record.title}</span></Button></TableCell>
          <TableCell>{record.updatedByName || '—'}</TableCell>
          <TableCell>{Number.isFinite(date.getTime()) ? <time dateTime={date.toISOString()}>{dateLabel.format(date)}</time> : '—'}</TableCell>
        </TableRow>
      })}</TableBody>
    </Table> : empty ? <div className="document-directory-empty">
      <span className="document-directory-empty-icon" aria-hidden="true"><BookOpen size={24} /></span>
      <h3>{collection ? t('这个文档集还没有文档', 'This collection has no documents yet') : t('还没有文档', 'No documents yet')}</h3>
      {writable && <div className="team-inline">
        <Button type="button" variant="primary" size="sm" onClick={create} disabled={pending}><Plus size={15} aria-hidden="true" />{collection ? t('创建第一篇文档', 'Create first document') : add}</Button>
        <Button type="button" variant="outline" size="sm" onClick={uploadFile} disabled={pending}><Upload size={15} aria-hidden="true" />{upload}</Button>
      </div>}
    </div> : <p className="team-muted document-directory-no-results">{t('没有匹配的文档', 'No matching documents')}</p>}
  </div>
}

function DocumentContent({ content, format, api, presentation, openWorkspaceLink }: { content: string; format: DocumentFormat; api: AssistantApi; presentation?: CsvPresentation; openWorkspaceLink?: (link: WorkspaceDeepLink) => void }) {
  const { t } = useUiLanguage()
  if (format === 'csv') return <DocumentSpreadsheet content={content} presentation={presentation} />
  if (!content) return <p className="team-muted">{t('正文为空。', 'Content is empty.')}</p>
  if (format === 'markdown') return <div className="markdown"><Markdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm, remarkUnderline]}
    urlTransform={url => parseWorkspaceDeepLink(url) ? url : defaultUrlTransform(url)} components={{ ...markdownTableComponents, a: ({ href, children }) => {
      const target = href ? parseWorkspaceDeepLink(href) : undefined
      if (target && openWorkspaceLink) return <a href={href} onClick={event => { event.preventDefault(); openWorkspaceLink(target) }}>{children}</a>
      return href && /^https?:/i.test(href)
        ? <a href={href} onClick={event => { event.preventDefault(); void api.openLink(href).catch(() => undefined) }}>{children}</a>
        : <span>{children}</span>
    } }}>{content}</Markdown></div>
  return <pre className="product-document-text">{content}</pre>
}

function CsvCells({ initial, change, presentation, changePresentation }: { initial: string[][]; change: (value: string, presentation?: CsvPresentation) => void; presentation?: CsvPresentation; changePresentation?: (value: CsvPresentation) => void }) {
  const { t } = useUiLanguage()
  const [rows, setRows] = useState(initial)
  const [rowIndex, setRowIndex] = useState(0)
  const [columnIndex, setColumnIndex] = useState(0)
  const [operationError, setOperationError] = useState('')
  const width = Math.max(...rows.map(row => row.length))
  const columns = Array.from({ length: width }, (_, column) => column)
  const results = evaluateSheet(rows)

  function update(next: string[][]) {
    setRows(next)
    change(formatCsv(next))
  }

  function structural(next: string[][], axis: 'row' | 'column', operation: 'insert' | 'delete' | 'swap', index: number, other?: number): boolean {
    try { const adjusted = adjustSheetReferences(next, axis, operation, index, other); setRows(adjusted); change(formatCsv(adjusted), presentation && adjustSheetPresentation(presentation, axis, operation, index, other)); setOperationError(''); return true }
    catch (error) { setOperationError(formatError(error)); return false }
  }

  function moveRow(direction: number) {
    const next = [...rows], destination = rowIndex + direction
    ;[next[rowIndex], next[destination]] = [next[destination], next[rowIndex]]
    if (structural(next, 'row', 'swap', rowIndex, destination)) setRowIndex(destination)
  }
  function moveColumn(direction: number) {
    const destination = columnIndex + direction
    const nextRows = rows.map(row => {
      const next = columns.map(column => row[column] ?? '')
      ;[next[columnIndex], next[destination]] = [next[destination], next[columnIndex]]
      return next
    })
    if (structural(nextRows, 'column', 'swap', columnIndex, destination)) setColumnIndex(destination)
  }

  return <>
    <p className="team-muted">{t('公式以 = 开头，支持单元格引用（如 A1）、四则运算、幂以及 SUM、AVERAGE、MIN、MAX、COUNT 和范围（如 SUM(A1:A3)）。第 1 行为表头。插入、删除或移动行列时会更新引用。', 'Start formulas with =. Use cell references such as A1, arithmetic, powers, SUM, AVERAGE, MIN, MAX, COUNT, and ranges such as SUM(A1:A3). The first row is the header. Inserting, deleting, or moving rows and columns updates cell references.')}</p>
    {operationError && <p className="team-error" role="alert" data-feedback="error">{operationError}</p>}
    <div className="product-table-wrap"><Table className="product-table product-table-editor">
      <TableBody>{rows.map((row, index) => <TableRow key={index}>
        <TableHead scope="row">{index === 0 ? t('表头', 'Header') : index}</TableHead>
        {columns.map(column => <TableCell key={column}><Input style={{ fontWeight: presentation?.cells[`${index}:${column}`]?.bold ? 'bold' : undefined, textAlign: presentation?.cells[`${index}:${column}`]?.align }} aria-label={index === 0 ? t(`列 ${column + 1} 名称`, `Column ${column + 1} name`) : t(`第 ${index} 行，第 ${column + 1} 列`, `Row ${index}, column ${column + 1}`)}
          value={row[column] ?? ''} onFocus={() => { setRowIndex(index); setColumnIndex(column) }} onChange={event => {
            const value = event.target.value
            update(rows.map((current, position) => position === index ? columns.map(which => which === column ? value : current[which] ?? '') : current))
          }} />{row[column]?.startsWith('=') && <output aria-label={t(`公式结果 ${index + 1}:${column + 1}`, `Formula result ${index + 1}:${column + 1}`)}>{results[index]?.[column]}</output>}</TableCell>)}</TableRow>)}</TableBody>
    </Table></div>
    {changePresentation && <div className="team-inline">
      <span>{t(`所选单元格：第 ${rowIndex + 1} 行，第 ${columnIndex + 1} 列`, `Selected cell in row ${rowIndex + 1}, column ${columnIndex + 1}`)}</span>
      <Button type="button" className="secondary-button" aria-pressed={!!presentation?.cells[`${rowIndex}:${columnIndex}`]?.bold} onClick={() => {
        const key = `${rowIndex}:${columnIndex}`, cells = { ...presentation?.cells }, style = { ...cells[key], bold: !cells[key]?.bold }
        if (!style.bold && (!style.align || style.align === 'left')) delete cells[key]; else cells[key] = style
        changePresentation({ version: 1, cells })
      }}>{t('加粗', 'Bold')}</Button>
      <label>{t('对齐', 'Alignment')}<Select value={presentation?.cells[`${rowIndex}:${columnIndex}`]?.align ?? 'left'} onChange={event => {
        const key = `${rowIndex}:${columnIndex}`, cells = { ...presentation?.cells }, style = { ...cells[key], align: event.target.value as 'left' | 'center' | 'right' }
        if (!style.bold && style.align === 'left') delete cells[key]; else cells[key] = style
        changePresentation({ version: 1, cells })
      }}><option value="left">{t('左对齐', 'Left')}</option><option value="center">{t('居中', 'Center')}</option><option value="right">{t('右对齐', 'Right')}</option></Select></label>
    </div>}
    <div className="team-inline">
      <label>{t('操作行', 'Row')}<Select aria-label={t('操作行', 'Row')} value={rowIndex} onChange={event => setRowIndex(Number(event.target.value))}>{rows.map((_, index) => <option key={index} value={index}>{index === 0 ? t('表头', 'Header') : t(`第 ${index} 行`, `Row ${index}`)}</option>)}</Select></label>
      <Button type="button" className="secondary-button" disabled={rowIndex === 0 || rowIndex === 1} onClick={() => moveRow(-1)}>{t('上移行', 'Move row up')}</Button>
      <Button type="button" className="secondary-button" disabled={rowIndex === 0 || rowIndex >= rows.length - 1} onClick={() => moveRow(1)}>{t('下移行', 'Move row down')}</Button>
      <Button type="button" className="secondary-button" disabled={rowIndex === 0} onClick={() => { if (structural(rows.filter((_, index) => index !== rowIndex), 'row', 'delete', rowIndex)) setRowIndex(Math.max(0, rowIndex - 1)) }}>{t('删除行', 'Delete row')}</Button>
      <Button type="button" className="secondary-button" disabled={rows.length >= editableSheetRows} onClick={() => { const next = [...rows]; next.splice(rowIndex + 1, 0, columns.map(() => '')); if (structural(next, 'row', 'insert', rowIndex + 1)) setRowIndex(rowIndex + 1) }}>{t('在下方插入行', 'Insert row below')}</Button>
    </div>
    <div className="team-inline">
      <label>{t('操作列', 'Column')}<Select aria-label={t('操作列', 'Column')} value={columnIndex} onChange={event => setColumnIndex(Number(event.target.value))}>{columns.map(index => <option key={index} value={index}>{rows[0]?.[index] || t(`列 ${index + 1}`, `Column ${index + 1}`)}</option>)}</Select></label>
      <Button type="button" className="secondary-button" disabled={columnIndex === 0} onClick={() => moveColumn(-1)}>{t('左移列', 'Move column left')}</Button>
      <Button type="button" className="secondary-button" disabled={columnIndex >= width - 1} onClick={() => moveColumn(1)}>{t('右移列', 'Move column right')}</Button>
      <Button type="button" className="secondary-button" disabled={width <= 1} onClick={() => { if (structural(rows.map(row => columns.filter(column => column !== columnIndex).map(column => row[column] ?? '')), 'column', 'delete', columnIndex)) setColumnIndex(Math.max(0, columnIndex - 1)) }}>{t('删除列', 'Delete column')}</Button>
      <Button type="button" className="secondary-button" disabled={width >= editableSheetColumns} onClick={() => { if (structural(rows.map((row, index) => { const next = columns.map(column => row[column] ?? ''); next.splice(columnIndex + 1, 0, index === 0 ? `列 ${width + 1}` : ''); return next }), 'column', 'insert', columnIndex + 1)) setColumnIndex(columnIndex + 1) }}>{t('在右侧插入列', 'Insert column right')}</Button>
    </div>
    <div className="team-inline">
      <Button type="button" className="secondary-button" disabled={rows.length >= editableSheetRows} onClick={() => { structural([...rows, columns.map(() => '')], 'row', 'insert', rows.length) }}>{t('添加行', 'Add row')}</Button>
      <Button type="button" className="secondary-button" disabled={width >= editableSheetColumns}
        onClick={() => { structural(rows.map((row, index) => [...columns.map(column => row[column] ?? ''), index === 0 ? `列 ${width + 1}` : '']), 'column', 'insert', width) }}>{t('添加列', 'Add column')}</Button>
    </div>
  </>
}

function DocumentEditor({ value, format, rows, change, presentation, changePresentation }: { value: string; format: DocumentFormat; rows: number; change: (value: string, presentation?: CsvPresentation) => void; presentation?: CsvPresentation; changePresentation?: (value: CsvPresentation) => void }) {
  const { t } = useUiLanguage()
  const [mode, setMode] = useState<'csv' | 'grid'>(() => { if (format !== 'csv') return 'csv'; try { const parsed = parseCsv(value); return parsed.length <= editableSheetRows && parsed.every(row => row.length <= editableSheetColumns) ? 'grid' : 'csv' } catch { return 'csv' } })
  const [error, setError] = useState('')

  if (format === 'csv') {
    const label = mode === 'grid' ? t('编辑 CSV 正文', 'Edit CSV content') : t('编辑单元格', 'Edit cells')
    let cells: string[][] | undefined
    if (mode === 'grid') {
      cells = parseCsv(value)
      if (!cells.length) cells = [['列 1'], ['']]
    }
    return <>
      <div className="team-inline"><Button type="button" className="secondary-button" onClick={() => {
        setError('')
        if (mode === 'grid') { if (Object.keys(presentation?.cells ?? {}).length) { setError(t('请先清除单元格格式，再切换到 CSV 正文编辑。', 'Clear cell formatting before switching to CSV text editing.')); return }; setMode('csv'); return }
        try {
          const parsed = parseCsv(value)
          if (parsed.length > editableSheetRows || parsed.some(row => row.length > editableSheetColumns)) throw new Error(t(`单元格编辑最多支持 ${editableSheetRows} 行与 ${editableSheetColumns} 列。`, `Cell editing supports up to ${editableSheetRows} rows and ${editableSheetColumns} columns.`))
          setMode('grid')
        } catch (reason) { setError(formatError(reason)) }
      }}>{label}</Button></div>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      {cells ? <CsvCells initial={cells} change={change} presentation={presentation} changePresentation={changePresentation} /> : <label>{t('CSV 正文', 'CSV content')}
        <Textarea rows={rows} value={value} maxLength={documentLimit} onChange={event => change(event.target.value)} /></label>}
    </>
  }
  if (format === 'markdown') return <div>{t('正文', 'Content')}<MarkdownEditor label={t('正文', 'Content')} rows={rows} value={value} maxLength={documentLimit}
    placeholder={t('输入正文，或用 / 插入内容', 'Write something or type / to insert a block')} blockMenu onChange={change} /></div>
  return <label>{t('正文', 'Content')}<Textarea rows={rows} value={value} maxLength={documentLimit} onChange={event => change(event.target.value)} /></label>
}

export function DocumentsPage({ api, snapshot, spaceId, documentId, collectionId: routeCollectionId, onSelect, useInChat, openTask, openLibrary, openWorkspaceLink, onDraftStateChange,
  taskId, openDocumentTask, closeDocumentTask, openDocument, openTaskChat, newTaskChat, runTask, sendKey, branchShortcut, openTaskLink, openMoveTask, draftTaskWithAgent }: Props) {
  const { t, language } = useUiLanguage()
  const [query, setQuery] = useState('')
  const directoryId = useId()
  const directoryToggle = useRef<HTMLButtonElement>(null)
  const [directoryRoute, setDirectoryRoute] = useState<string>()
  const locationKey = JSON.stringify([spaceId, routeCollectionId, documentId])
  const directoryOpen = directoryRoute === locationKey
  const [collectionEditor, setCollectionEditor] = useState<CollectionEditor>()
  const collectionEditorTrigger = useRef<HTMLButtonElement | null>(null)
  const collectionMenuTrigger = useRef<HTMLButtonElement>(null)
  const [deleteCollection, setDeleteCollection] = useState(false)
  const [collectionMenu, setCollectionMenu] = useState(false)
  const collectionMenuTransfer = useRef(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreTransferFocus = useRef(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const historyButton = useRef<HTMLButtonElement>(null)
  const historyTrigger = useRef<HTMLButtonElement | null>(null)
  const restoreHistoryFocus = useRef(false)
  function openHistory(trigger: HTMLButtonElement | null) {
    historyTrigger.current = trigger
    setFailure('')
    setRequestedVersion(undefined)
    setPreview(undefined)
    setHistory(true)
  }
  function closeHistory() {
    if (pending) return
    restoreHistoryFocus.current = true
    setHistory(false)
  }
  const [folderImport, setFolderImport] = useState<{ parentId?: string; files: { path: string; content: string }[] }>()
  const [wide, setWide] = useState(() => localStorage.getItem('crewmesh.documentWide') === 'true')
  const [copied, setCopied] = useState(false)
  const copyContext = useRef({ organizationId: snapshot.workspace.organizationId, documentId })
  copyContext.current = { organizationId: snapshot.workspace.organizationId, documentId }
  const [record, setRecord] = useState<OpenDocument>()
  const [draft, setDraft] = useState<DocumentDraft>()
  const [history, setHistory] = useState(false)
  useLayoutEffect(() => {
    if (history || !restoreHistoryFocus.current) return
    restoreHistoryFocus.current = false
    historyTrigger.current?.focus({ preventScroll: true })
  }, [history])
  const [requestedVersion, setRequestedVersion] = useState<number>()
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const [preview, setPreview] = useState<{ id: string; revision: number; version?: DocumentVersion; error?: string }>()
  const [creating, setCreating] = useState<{ title: string; format: DocumentFormat; content: string; parentId?: string; uploaded?: true }>()
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [treeAction, setTreeAction] = useState<{ kind: 'rename' | 'move' | 'delete'; record: DocumentSummary; expectedTree: DocumentTreeStamp[] }>()
  const [treeName, setTreeName] = useState('')
  const [treeTarget, setTreeTarget] = useState('')
  const [moveSpace, setMoveSpace] = useState('')
  const [moveCollection, setMoveCollection] = useState('')
  const [linkTask, setLinkTask] = useState<{ documentId: string; taskId: string }>()
  const linkTaskTrigger = useRef<HTMLButtonElement | null>(null)
  const [treeQuery, setTreeQuery] = useState('')
  const [forwarding, setForwarding] = useState(false)
  const [forwarded, setForwarded] = useState(false)
  const [newTask, setNewTask] = useState<{ documentId: string; title: string; description: string }>()
  const taskRequestId = useRef('')
  const taskAction = useWorkspaceAction()
  const taskPanel = useRef<HTMLDivElement>(null)
  const documentPanel = useRef<HTMLElement>(null)
  const previousTask = useRef<string>(undefined)
  const [taskExpanded, setTaskExpanded] = useState(false)
  const [link, setLink] = useState('')
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState('')
  const [documentNotice, setDocumentNotice] = useState('')
  const [importReceipt, setImportReceipt] = useState<{ id: string; title: string }>()
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const uploadParent = useRef<string>(undefined)
  const formId = useId()
  const allRecords = (snapshot.workspace.documents ?? []).filter(item => item.spaceId === spaceId)
  const collections = (snapshot.workspace.documentCollections ?? []).filter(item => item.spaceId === spaceId)
  const meta = allRecords.find(item => item.id === documentId)
  const collection = collections.find(item => item.id === (meta ? meta.collectionId : routeCollectionId))
  const collectionId = collection?.id
  const records = allRecords.filter(item => item.collectionId === collectionId)
  const folders = records.filter(item => item.format === 'folder' || item.format === 'markdown')
  const space = snapshot.workspace.spaces.find(item => item.id === spaceId)
  const canCreate = !spaceId || spaceWritable(space)
  const writableSpaces = snapshot.workspace.spaces.filter(spaceWritable)
  const editorSpace = writableSpaces.find(item => item.id === collectionEditor?.spaceId)
  const collectionToRename = collectionEditor?.kind === 'rename' ? collections.find(item => item.id === collectionEditor.id && item.canEdit) : undefined
  const canSaveCollection = !!(collectionEditor?.name.trim() && (collectionEditor.kind === 'rename' ? collectionToRename : editorSpace))
  const selected = meta && record?.id === meta.id ? record : undefined
  const stale = selected && meta && meta.revision > selected.revision
  const project = snapshot.workspace.project
  const tasks = (project?.tasks ?? []).filter(task => task.spaceId === spaceId && !task.archived && task.deletedAt === undefined)
  const task = project?.tasks.find(item => item.id === taskId && item.spaceId === spaceId && item.deletedAt === undefined)
  const inDocumentTask = task && meta?.taskIds.includes(task.id) ? task : undefined
  const mutateTask: ProjectMutation = (command, onSuccess) => {
    void taskAction.run(async () => {
      const result = await api.workspaceCommand(command)
      onSuccess?.(result)
    })
  }
  const taskContext = project && { snapshot, project, pending: taskAction.pending, error: taskAction.error, mutate: mutateTask }
  const fullTaskForm = !!(snapshot.workspace.supportsDocumentTaskCreation && space && taskContext)
  const taskDraftDocument = newTask && selected?.id === newTask.documentId && meta?.canEdit ? selected : undefined
  useLayoutEffect(() => {
    if (inDocumentTask) taskPanel.current?.focus({ preventScroll: true })
    else if (previousTask.current) documentPanel.current?.focus({ preventScroll: true })
    previousTask.current = inDocumentTask?.id
  }, [inDocumentTask?.id])
  useLayoutEffect(() => {
    if (collectionId && !documentId) documentPanel.current?.focus({ preventScroll: true })
  }, [collectionId, documentId])
  const linkingDocument = linkTask && allRecords.find(item => item.id === linkTask.documentId)
  const linkableTasks = linkingDocument && canLinkDocument(linkingDocument) ? tasks.filter(task => !linkingDocument.taskIds.includes(task.id)) : []
  const targetTask = linkableTasks.find(task => task.id === linkTask?.taskId)
  const directoryMatcher = createSearchMatcher(query)
  const list = query.trim() ? records.filter(item => directoryMatcher.matches(item.title)) : records
  const recordIds = new Set(records.map(item => item.id))
  const directory = query.trim() ? list : records.filter(item => !item.parentId || !recordIds.has(item.parentId))
  const treeInvalid = new Set(treeAction?.expectedTree.map(stamp => stamp.id))
  const selectedId = meta?.id
  const previewMetadata = selected?.history.find(item => item.revision === requestedVersion) ?? selected?.history[0]
  const previewRevision = previewMetadata?.revision
  const currentPreview = preview && preview.id === selectedId && preview.revision === previewRevision ? preview : undefined
  const version = currentPreview?.version

  useEffect(() => {
    setRecord(undefined)
    setDraft(undefined)
    setPreview(undefined)
    setHistory(false)
    setForwarding(false)
    setForwarded(false)
    setCopied(false)
    setLink('')
    setFailure('')
    setDocumentNotice('')
    setImportReceipt(undefined)
    if (!selectedId) return
    let mounted = true
    void api.workspaceCommand({ type: 'document.open', id: selectedId })
      .then(result => { if (mounted) setRecord(result.document) })
      .catch(error => { if (mounted) setFailure(formatError(error)) })
    return () => { mounted = false }
  }, [api, selectedId])

  useEffect(() => {
    if (!history || !selectedId || previewRevision === undefined) return
    let active = true
    void api.workspaceCommand({ type: 'document.version', id: selectedId, revision: previewRevision })
      .then(({ documentVersion }) => {
        if (!documentVersion) throw new Error(t('无法读取所选版本。', 'The selected version could not be loaded.'))
        if (active) setPreview({ id: selectedId, revision: previewRevision, version: documentVersion })
      })
      .catch(error => { if (active) setPreview({ id: selectedId, revision: previewRevision, error: formatError(error) }) })
    return () => { active = false }
  }, [api, history, selectedId, previewRevision, previewAttempt, t])

  const ancestors: DocumentSummary[] = []
  const visited = new Set<string>()
  let ancestorId = meta?.parentId
  while (ancestorId && !visited.has(ancestorId)) {
    visited.add(ancestorId)
    const ancestor = records.find(item => item.id === ancestorId)
    if (!ancestor) break
    ancestors.unshift(ancestor)
    ancestorId = ancestor.parentId
  }

  const sheetDraft = draft?.kind === 'spreadsheet' ? draft : undefined
  const sheetConflict = !!sheetDraft && sheetDraft.baseRevision !== meta?.revision
  const sheetTooLarge = !!sheetDraft && sheetDraft.content.length > documentLimit
  const changed = !!sheetDraft || (!!draft && (draft.title !== selected?.title || draft.content !== selected?.content || JSON.stringify(draft.csvPresentation?.cells ?? {}) !== JSON.stringify(selected?.csvPresentation?.cells ?? {})))
  const draftChangeCallback = useRef(onDraftStateChange)
  draftChangeCallback.current = onDraftStateChange
  useLayoutEffect(() => { onDraftStateChange?.(changed ? selectedId : undefined) }, [onDraftStateChange, changed, selectedId])
  useLayoutEffect(() => () => { draftChangeCallback.current?.(undefined) }, [])

  function confirmLeave() {
    return !changed || window.confirm(t('放弃本次修改？', 'Discard your changes?'))
  }

  function changeSpreadsheet(content: string, original: string, csvPresentation?: CsvPresentation) {
    if (!selected || !meta?.canEdit || pending || (stale && !sheetDraft)) return
    setDraft(current => {
      if (current?.kind === 'document') return current
      const baseContent = current?.baseContent ?? original
      if (content === baseContent) return undefined
      return { kind: 'spreadsheet', baseRevision: current?.baseRevision ?? selected.revision, baseContent, title: selected.title, content, csvPresentation }
    })
  }

  function saveDraft() {
    if (!selected || !draft || !meta?.canEdit || pending || sheetConflict || sheetTooLarge) return
    const { title, content, csvPresentation } = draft
    const revision = sheetDraft?.baseRevision ?? selected.revision
    void run(async () => {
      if (selected.format === 'csv') parseCsv(content)
      const result = await api.workspaceCommand({ type: 'document.save', id: selected.id, revision, title, content, csvPresentation })
      if (copyContext.current.documentId !== selected.id) return
      if (result.document) setRecord(result.document)
      setDraft(current => current === draft ? undefined : current)
    })
  }

  function chooseSearchResult(document: DocumentSummary) {
    if (document.id !== selectedId && !confirmLeave()) return
    setQuery('')
    setSearchOpen(false)
    setDirectoryRoute(undefined)
    if (document.id !== selectedId) openLibrary(document.spaceId ?? null, { documentId: document.id })
  }

  function select(id: string | null) {
    if (!confirmLeave()) return false
    setDirectoryRoute(undefined)
    onSelect(id, collectionId)
    if (directoryOpen && directoryToggle.current?.offsetWidth) {
      requestAnimationFrame(() => documentPanel.current?.focus({ preventScroll: true }))
    }
    return true
  }

  function switchLibrary(id: string | null) {
    if (!confirmLeave()) return
    setQuery('')
    openLibrary(id)
  }

  function openCollection(id?: string) {
    if (!confirmLeave()) return
    setQuery('')
    onSelect(null, id)
  }

  function newCollection(trigger: HTMLButtonElement) {
    collectionEditorTrigger.current = trigger
    setFailure('')
    setCollectionEditor({ kind: 'create', name: '', spaceId: spaceId ?? (writableSpaces.length === 1 ? writableSpaces[0].id : undefined) })
  }

  function closeCollectionEditor() {
    setCollectionEditor(undefined)
    setFailure('')
    const trigger = collectionEditorTrigger.current
    collectionEditorTrigger.current = null
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }))
  }

  function saveCollection() {
    if (!collectionEditor || !canSaveCollection || pending) return
    const name = collectionEditor.name.trim()
    if (collectionToRename) {
      void run(async () => {
        await api.workspaceCommand({ type: 'document.collectionRename', id: collectionToRename.id, name })
        closeCollectionEditor()
      })
    } else if (editorSpace && confirmLeave()) {
      void run(async () => {
        const result = await api.workspaceCommand({ type: 'document.collectionCreate', spaceId: editorSpace.id, name })
        if (!result.id) throw new Error(t('无法打开新建的文档集。', 'The new collection could not be opened.'))
        collectionEditorTrigger.current = null
        setCollectionEditor(undefined)
        setQuery('')
        openLibrary(editorSpace.id, { collectionId: result.id })
      })
    }
  }

  async function run(action: () => Promise<void>) {
    setFailure('')
    setPending(true)
    try { await action() }
    catch (error) { setFailure(formatError(error)) }
    finally { setPending(false) }
  }

  async function command(input: DocumentCommand) {
    const result = await api.workspaceCommand(input)
    if (result.document) setRecord(result.document)
    return result
  }

  function copyDocumentLink(documentId: string) {
    setCopied(false)
    const organizationId = snapshot.workspace.organizationId
    if (!organizationId) { setFailure(t('当前组织不可用，无法复制文档链接。', 'The organization is unavailable. The document link could not be copied.')); return }
    const selectedId = copyContext.current.documentId
    void run(async () => {
      await api.copyText(formatDocumentDeepLink({ organizationId, documentId }))
      if (copyContext.current.organizationId === organizationId && copyContext.current.documentId === selectedId) setCopied(true)
    })
  }

  function beginTreeAction(kind: 'rename' | 'move' | 'delete', item: DocumentSummary) {
    const expectedTree = kind === 'move' ? stampTree(item.id, allRecords) : []
    if (draft && (item.id === selectedId || expectedTree.some(stamp => stamp.id === selectedId))) {
      setFailure(t('请先保存或取消当前编辑。', 'Save or discard your current changes first.'))
      return
    }
    setFailure('')
    setTreeName(item.title)
    setTreeTarget(item.parentId ?? '')
    setMoveSpace(item.spaceId ?? '')
    setMoveCollection(item.collectionId ?? '')
    setTreeQuery('')
    setTreeAction({ kind, record: item, expectedTree })
  }

  function openLinkTask(item: DocumentSummary, trigger: HTMLButtonElement | null) {
    setFailure('')
    setDocumentNotice('')
    linkTaskTrigger.current = trigger
    setLinkTask({ documentId: item.id, taskId: '' })
  }

  function createTaskFromDocument(document: DocumentSummary) {
    taskRequestId.current = crypto.randomUUID()
    setFailure('')
    setNewTask({ documentId: document.id, title: fullTaskForm ? '' : document.title, description: '' })
  }

  function closeLinkTask() {
    const trigger = linkTaskTrigger.current
    linkTaskTrigger.current = null
    setLinkTask(undefined)
    setFailure('')
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }) })
  }

  function download(document: OpenDocument) {
    const { format, content } = document
    if (format === 'folder') return
    void run(async () => {
      const file = format === 'csv' ? formatCsv(parseCsv(content).map(row => row.map(cell => /^\s*[=+@-]/.test(cell) ? `'${cell}` : cell))) : content
      await api.saveTextFile(format, file)
    })
  }

  function uploadDirectory(parentId?: string) {
    uploadParent.current = parentId
    folderInput.current?.click()
  }

  function upload(parentId?: string) {
    uploadParent.current = parentId
    fileInput.current?.click()
  }

  function finishImport(id: string | undefined, title: string, parentId?: string) {
    if (!id) return
    setQuery('')
    if (parentId || changed) setImportReceipt({ id, title })
    else onSelect(id, collectionId)
  }

  function closeDocumentCreate() {
    if (pending) return
    setCreating(undefined)
    setFailure('')
  }

  function closeFolderImport() {
    if (pending) return
    setFolderImport(undefined)
    setFailure('')
  }

  return <section className="product-documents" data-directory-open={directoryOpen || undefined} data-task-expanded={inDocumentTask && taskExpanded ? 'true' : undefined}>
    <div className="document-compact-toolbar" hidden={!!inDocumentTask}>
      <Button ref={directoryToggle} type="button" size="sm" variant="ghost" aria-expanded={directoryOpen} aria-controls={directoryId}
        onClick={() => setDirectoryRoute(directoryOpen ? undefined : locationKey)}>
        <Library size={15} />{t('文档目录', 'Document directory')}<ChevronDown size={13} />
      </Button>
    </div>
    <aside id={directoryId} className="product-document-sidebar" inert={!!inDocumentTask && taskExpanded}>
      <div className="product-document-head">
        <h1><BookOpen size={18} />{space?.name ?? t('我的文档', 'My documents')}</h1>
        {canCreate && <div className="team-inline">
          <Button type="button" className="icon-button" aria-label={t('新建文档', 'New document')} title={t('新建文档', 'New document')}
            onClick={() => setCreating({ title: '', content: '', format: 'markdown' })}><Plus size={17} /></Button>
          <Button type="button" className="icon-button" aria-label={t('上传文件夹', 'Upload folder')} title={t('上传文件夹', 'Upload folder')} onClick={() => uploadDirectory()}><Folder size={16} /></Button>
          <Button type="button" className="icon-button" aria-label={t('上传文档', 'Upload document')} title={t('上传 Markdown、TXT 或 CSV', 'Upload Markdown, TXT, or CSV')}
            onClick={() => upload()}><Upload size={16} /></Button>
          <input ref={element => { folderInput.current = element; element?.setAttribute('webkitdirectory', '') }} type="file" hidden multiple onChange={event => {
            const files = Array.from(event.currentTarget.files ?? [])
            const parentId = uploadParent.current
            event.currentTarget.value = ''
            if (!files.length) return
            void run(async () => {
              if (files.length > documentImportFileLimit) throw new Error('文件夹最多支持 200 个文件。')
              let total = 0
              const prepared: { path: string; content: string }[] = []
              for (const file of files) {
                const path = file.webkitRelativePath
                const parts = path.split('/')
                if (!path || parts.length < 2 || parts.length > documentImportDepthLimit + 1) throw new Error('文件路径无效或层级过深。')
                if (!/\.(md|markdown|txt|csv)$/i.test(file.name)) throw new Error(`不支持导入“${path}”：仅支持 Markdown、TXT 和 CSV，未导入任何文件。`)
                if (file.size > documentLimit * 4) throw new Error(`“${path}”超出单文件大小限制。`)
                let content: string
                try { content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
                catch { throw new Error(`“${path}”不是有效的 UTF-8 文本。`) }
                if (content.length > documentLimit) throw new Error(`“${path}”超出单文件大小限制。`)
                total += content.length
                if (total > documentImportTotalLimit) throw new Error('文件夹内容总量超出限制。')
                if (/\.csv$/i.test(file.name)) parseCsv(content)
                prepared.push({ path, content })
              }
              setFolderImport({ parentId, files: prepared })
            })
          }} />
          <input ref={fileInput} type="file" hidden accept=".md,.markdown,.txt,.csv" onChange={event => {
            const file = event.currentTarget.files?.[0]
            const parentId = uploadParent.current
            event.currentTarget.value = ''
            if (file) void run(async () => {
              if (file.size > documentLimit * 4) throw new Error('文档超出大小限制。')
              const suffix = file.name.split('.').at(-1)?.toLowerCase()
              const fileFormat = suffix === 'csv' ? 'csv' : suffix === 'txt' ? 'text' : suffix === 'md' || suffix === 'markdown' ? 'markdown' : null
              if (!fileFormat) throw new Error('请选择 Markdown、TXT 或 CSV 文件。')
              const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
              if (content.length > documentLimit) throw new Error('文档超出大小限制。')
              setCreating({ title: file.name, content, format: fileFormat, parentId, uploaded: true })
            })
          }} />
        </div>}
      </div>
      <nav className="product-document-libraries" aria-label={t('切换文档库', 'Switch document library')}>
        <Button type="button" className="home-nav-item" aria-current={!spaceId ? 'page' : undefined} onClick={() => switchLibrary(null)}>
          <BookOpen size={15} /><span>{t('我的文档', 'My documents')}</span>
        </Button>
        <div className="product-document-library-label document-team-library-heading">
          <span>{t('团队文档', 'Team documents')}</span>
          {!spaceId && snapshot.workspace.supportsDocumentCollections && writableSpaces.length > 0 &&
            <Button type="button" className="icon-button" aria-label={t('新建文档集', 'New collection')} onClick={event => newCollection(event.currentTarget)}><Plus size={15} aria-hidden="true" /></Button>}
        </div>
        {snapshot.workspace.spaces.filter(item => !item.archived).map(item => <Button type="button" key={item.id}
          className="home-nav-item" aria-current={item.id === spaceId ? 'page' : undefined} onClick={() => switchLibrary(item.id)}>
          <Folder size={15} /><span>{item.name}</span>
        </Button>)}
      </nav>
      {spaceId && snapshot.workspace.supportsDocumentCollections && <section className="document-collections" aria-label={t('空间文档集', 'Space collections')}>
        <div className="document-collections-heading"><span>{t('空间文档集', 'Space collections')}</span>{canCreate && <Button type="button" className="icon-button" aria-label={t('新建文档集', 'New collection')} onClick={event => newCollection(event.currentTarget)}><Plus size={15} aria-hidden="true" /></Button>}</div>
        <Button type="button" className="home-nav-item" aria-current={!collectionId ? 'page' : undefined} onClick={() => openCollection()}>{t('空间文档', 'Space documents')}</Button>
        {collections.map(item => <Button key={item.id} type="button" className="home-nav-item" aria-current={collectionId === item.id ? 'page' : undefined} onClick={() => openCollection(item.id)}><BookOpen size={15} />{item.name}</Button>)}
        {!collections.length && <p className="team-muted">{t('还没有文档集', 'No collections yet')}</p>}
        {collection?.canEdit && <DropdownMenu open={collectionMenu} onOpenChange={setCollectionMenu} modal={false}>
          <DropdownMenuTrigger asChild><Button ref={collectionMenuTrigger} type="button" className="secondary-button" aria-label={t(`管理文档集 ${collection.name}`, `Manage collection ${collection.name}`)}><Ellipsis size={15} />{t('管理文档集', 'Manage collection')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent className="product-document-menu" align="start" aria-label={t('文档集操作', 'Collection actions')}
            onCloseAutoFocus={event => { if (collectionMenuTransfer.current) { event.preventDefault(); collectionMenuTransfer.current = false } }}>
            <DropdownMenuItem onSelect={() => {
              collectionMenuTransfer.current = true
              collectionEditorTrigger.current = collectionMenuTrigger.current
              setFailure('')
              setCollectionEditor({ kind: 'rename', id: collection.id, name: collection.name, spaceId: collection.spaceId })
            }}>{t('重命名', 'Rename')}</DropdownMenuItem>
            <DropdownMenuItem disabled={records.length > 0} title={records.length > 0 ? t('请先移除文档集中的所有文档', 'Remove all documents from the collection first') : t('删除空文档集', 'Delete empty collection')} onSelect={() => { collectionMenuTransfer.current = true; setDeleteCollection(true) }}>{t('删除空文档集', 'Delete empty collection')}</DropdownMenuItem>
            {records.length > 0 && <DropdownMenuLabel>{t('请先移除文档集中的所有文档。', 'Remove all documents from the collection first.')}</DropdownMenuLabel>}
          </DropdownMenuContent>
        </DropdownMenu>}
      </section>}
      <div className="product-document-list-label">{t('文档目录', 'Document directory')}</div>
      <div className="document-search-controls">
        <Input type="search" aria-label={t('筛选当前目录', 'Filter current directory')} placeholder={t('筛选当前目录', 'Filter current directory')} value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); setSearchOpen(true) } }} />
        <Button type="button" className="icon-button" aria-label={t('搜索文档', 'Search documents')} title={t('搜索所有文档', 'Search all documents')} onClick={() => setSearchOpen(true)}><Search size={15} /></Button>
      </div>
      {list.length ? <DocumentTree records={list} canCopy={!!snapshot.workspace.organizationId && !pending} selectedId={documentId} select={select} createChild={(id, format = 'markdown') => setCreating({ title: '', content: '', format, parentId: id })} uploadChild={upload} uploadFolder={uploadDirectory} linkToTask={pending ? undefined : openLinkTask} action={(kind, item) => {
        if (kind === 'copy') { copyDocumentLink(item.id); return }
        beginTreeAction(kind, item)
      }} /> : <p className="team-empty">{query ? t('没有匹配的文档', 'No matching documents') : t('还没有文档', 'No documents yet')}</p>}
    </aside>
    <section ref={documentPanel} tabIndex={-1} className="product-document-main" inert={!!inDocumentTask} aria-label={t('文档内容', 'Document content')}>
      {!meta && failure && !creating && !folderImport && !linkTask && !collectionEditor && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
      {forwarded && <FeedbackNotice tone="success" message={t('已转发到对方的收件箱。', 'Forwarded to the recipient’s inbox.')} />}
      {copied && <FeedbackNotice tone="success" message={t('已复制内部链接。', 'Internal link copied.')} />}
      {documentNotice && <FeedbackNotice message={documentNotice} />}
      {importReceipt && records.some(item => item.id === importReceipt.id) && <div className="team-inline document-import-notice">
        <FeedbackNotice tone="success" message={t(`已导入「${importReceipt.title}」。`, `Imported “${importReceipt.title}”.`)} />
        <Button type="button" variant="outline" size="sm" onClick={() => { if (select(importReceipt.id)) setImportReceipt(undefined) }}>{t('打开导入结果', 'Open imported item')}</Button>
      </div>}
      {!meta && <DocumentDirectory title={collection?.name ?? (spaceId ? t('空间文档', 'Space documents') : t('我的文档', 'My documents'))}
        records={directory} empty={records.length === 0} collection={!!collection} open={select}
        create={() => setCreating({ title: '', content: '', format: 'markdown' })} uploadFile={() => upload()} uploadFolder={() => uploadDirectory()}
        writable={canCreate} pending={pending} />}
      {meta && <article style={{ maxWidth: wide ? 'none' : '900px', marginInline: 'auto' }}>
        <nav className="document-breadcrumb" aria-label={t('文档路径', 'Document path')}>
          <Button type="button" onClick={() => switchLibrary(spaceId ?? null)}>{space?.name ?? t('我的文档', 'My documents')}</Button>
          {collection && <span> / <Button type="button" onClick={() => select(null)}>{collection.name}</Button></span>}
          {ancestors.map(item => <span key={item.id}> / <Button type="button" onClick={() => select(item.id)}>{item.title}</Button></span>)}
          <span aria-current="page"> / {meta.title}</span>
        </nav>
        <header className="team-page-heading">
          <h2>{meta.title}</h2>
          <div className="team-inline">
            {meta.canEdit && !draft && <Button type="button" className="team-primary" disabled={pending || !selected} onClick={() => {
              if (selected) setDraft({ kind: 'document', title: selected.title, content: selected.content, csvPresentation: selected.csvPresentation ?? (selected.format === 'csv' ? { version: 1, cells: {} } : undefined) })
            }}>{t('编辑', 'Edit')}</Button>}
            {meta.format !== 'folder' && <>
              <Button type="button" className="secondary-button" disabled={pending || !selected} onClick={() => { if (selected) useInChat(selected) }}>{t('用于对话', 'Use in conversation')}</Button>
              {meta.spaceId && !space?.archived && <Button type="button" className="secondary-button" disabled={pending || !selected}
                onClick={() => { setForwarded(false); setForwarding(true) }}>{t('转发', 'Forward')}</Button>}
              <Button type="button" className="secondary-button" disabled={pending || !selected} aria-label={t('下载文档', 'Download document')} title={meta.format === 'csv' ? '下载 CSV（公式开头的单元格会转为文本）' : '下载文档'}
                onClick={() => { if (selected) download(selected) }}><Download size={15} /></Button>
            </>}
            <Button ref={historyButton} type="button" className="secondary-button" disabled={pending || !!draft || !selected} aria-haspopup="dialog" onClick={() => openHistory(historyButton.current)}><History size={15} />{t('版本', 'Versions')}</Button>
            <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen} modal={false}>
              <DropdownMenuTrigger asChild><Button ref={moreButton} type="button" className="secondary-button" disabled={pending}><Ellipsis size={15} />{t('更多操作', 'More actions')}</Button></DropdownMenuTrigger>
              <DropdownMenuContent className="document-action-menu" align="end" aria-label={t('文档更多操作', 'More document actions')}
                onCloseAutoFocus={event => { if (moreTransferFocus.current) { event.preventDefault(); moreTransferFocus.current = false } }}>
                {meta && !draft && canLinkDocument(meta) && <>
                  <DropdownMenuItem onSelect={() => { moreTransferFocus.current = true; openLinkTask(meta, moreButton.current) }}><ListPlus />{t('添加到任务', 'Add to task')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => createTaskFromDocument(meta)}><Plus />{t('从文档创建任务', 'Create task from document')}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>}
                {meta?.canEdit && !draft && <DropdownMenuItem onSelect={() => { moreTransferFocus.current = true; beginTreeAction('rename', meta) }}><Pencil />{t('重命名', 'Rename')}</DropdownMenuItem>}
                <DropdownMenuItem disabled={!snapshot.workspace.organizationId || pending} onSelect={() => copyDocumentLink(meta.id)}><Copy />{t('复制链接', 'Copy link')}</DropdownMenuItem>
                {meta?.canEdit && !draft && <DropdownMenuItem onSelect={() => { moreTransferFocus.current = true; beginTreeAction('move', meta) }}><FolderInput />{t('移动到', 'Move to')}</DropdownMenuItem>}
                {meta.format !== 'folder' && <DropdownMenuItem disabled={!selected} onSelect={() => { if (selected) download(selected) }}><Download />{t('下载', 'Download')}</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!!draft || !selected} onSelect={() => { moreTransferFocus.current = true; openHistory(moreButton.current) }}><History />{t('历史版本', 'Version history')}</DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><MoveHorizontal />{t('页面宽度', 'Page width')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent><DropdownMenuRadioGroup value={wide ? 'wide' : 'standard'} onValueChange={value => {
                    setWide(value === 'wide')
                    localStorage.setItem('crewmesh.documentWide', String(value === 'wide'))
                  }}>
                    <DropdownMenuRadioItem value="standard">{t('标准宽度', 'Standard width')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="wide">{t('宽页面', 'Wide page')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup></DropdownMenuSubContent>
                </DropdownMenuSub>
                {meta.canEdit && (meta.format === 'folder' || meta.format === 'markdown') && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><Folder />{t('下级文档', 'Child documents')}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem onSelect={() => { moreTransferFocus.current = true; setCreating({ title: '', content: '', format: 'markdown', parentId: meta.id }) }}>{t('新建下级文档', 'New child document')}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => upload(meta.id)}>{t('上传下级文档', 'Upload child document')}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => uploadDirectory(meta.id)}>{t('上传下级文件夹', 'Upload child folder')}</DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </>}
                {meta?.canEdit && !draft && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="team-danger" disabled={!selected} onSelect={() => { moreTransferFocus.current = true; setFailure(''); setDeleteConfirm(true) }}><Trash2 />{t('删除', 'Delete')}</DropdownMenuItem>
                </>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <div className="document-update-feedback">
          <p className={failure ? 'team-error' : 'team-muted'} role={failure ? 'alert' : 'status'} data-feedback={failure ? 'error' : 'info'}>
            {failure || (stale ? t('有更新的版本。', 'A newer version is available.') : '')}
            {stale && sheetConflict && t('表格草稿已保留。取消草稿后可重新加载。', ' Your spreadsheet draft is preserved. Discard it to reload.')}</p>
          <Button type="button" className="secondary-button" data-layout-hidden={(!stale && !failure) || !!draft || undefined} disabled={(!stale && !failure) || !!draft || pending}
            onClick={() => void run(async () => { await command({ type: 'document.open', id: meta.id }) })}>{t('重新加载', 'Reload')}</Button>
        </div>
        <div className="document-reader" data-document-format={meta.format} data-editing={!!draft || undefined}
          tabIndex={meta.format !== 'folder' || draft ? 0 : undefined} role="region" aria-label={t('正文', 'Document body')} aria-busy={!selected && !failure}>
        {!selected ? <div className="document-body-placeholder">{!failure && <LoadingSkeleton variant="editor" label={t('正在加载文档…', 'Loading document…')} />}</div> :
          draft?.kind === 'document' ? <form className="team-form" onSubmit={event => { event.preventDefault(); saveDraft() }}>
          <label>{t('标题', 'Title')}<Input value={draft.title} maxLength={160} required onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
          {selected.format !== 'folder' && <DocumentEditor value={draft.content} format={selected.format} rows={16}
            presentation={draft.csvPresentation} changePresentation={csvPresentation => setDraft({ ...draft, csvPresentation })}
            change={(content, csvPresentation) => setDraft({ ...draft, content, csvPresentation: csvPresentation ?? draft.csvPresentation })} />}
          <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setDraft(undefined)}>{t('取消', 'Cancel')}</Button>
            <Button type="submit" className="team-primary" disabled={pending || !meta?.canEdit}>{t('保存', 'Save')}</Button></div>
        </form> : <>
          {meta.format === 'csv' ? <>
            <DocumentSpreadsheet key={selected.id} content={sheetDraft?.content ?? selected.content}
              presentation={sheetDraft ? sheetDraft.csvPresentation : selected.csvPresentation}
              disabled={pending || (!!stale && !sheetDraft)} change={meta?.canEdit ? changeSpreadsheet : undefined} />
            {sheetDraft && <div className="csv-inline-actions" role="group" aria-label={t('表格更改', 'Spreadsheet changes')}>
              <span className={sheetTooLarge ? 'team-error' : 'team-muted'} role="status" data-feedback="error">{sheetTooLarge ? t('表格超出文档大小限制。', 'The spreadsheet exceeds the document size limit.') : t('表格更改尚未保存', 'Spreadsheet changes are unsaved')}</span>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { setDraft(undefined); setFailure('') }}>{t('取消', 'Cancel')}</Button>
              <Button type="button" variant="primary" size="sm" disabled={pending || sheetConflict || sheetTooLarge || !meta?.canEdit} onClick={saveDraft}>{pending ? t('正在保存…', 'Saving…') : t('保存表格', 'Save spreadsheet')}</Button>
            </div>}
          </> : meta.format !== 'folder' && <DocumentContent api={api} format={meta.format} content={selected.content} openWorkspaceLink={openWorkspaceLink} />}
        </>}
        </div>
        {draft?.kind !== 'document' && <>
          {(meta.format === 'folder' || meta.format === 'markdown') && records.some(item => item.parentId === meta.id) && <section><h3>{t('下级文档', 'Child documents')}</h3><DocumentTree records={records.filter(item => item.parentId === meta.id)} selectedId={documentId} select={select} /></section>}
          {meta.format !== 'folder' && spaceId && (meta.canEdit || !!meta.taskIds.length) && <footer className="product-document-actions">
            <div className="team-form">
              <h3>{t('关联任务', 'Related tasks')}</h3>
              {meta?.canEdit && <Button type="button" className="secondary-button" disabled={pending} onClick={() => createTaskFromDocument(meta)}><Plus size={15} />{t('从文档创建任务', 'Create task from document')}</Button>}
              {tasks.filter(task => meta?.taskIds.includes(task.id)).map(task => <div key={task.id} className="team-inline">
                <Button type="button" className="secondary-button" onClick={() => { setTaskExpanded(false); openDocumentTask(task.id) }}>{task.key} {task.title}</Button>
                {meta?.canEdit && <Button type="button" className="secondary-button" disabled={pending}
                  onClick={() => void run(async () => { await command({ type: 'document.link', id: meta.id, taskId: task.id, linked: false }) })}>{t('取消关联', 'Unlink')}</Button>}
              </div>)}
              {meta?.canEdit && <div className="team-inline">
                <Select aria-label={t('选择要关联的任务', 'Select a task to link')} value={link} onChange={event => setLink(event.target.value)}>
                  <option value="">{t('选择任务', 'Select task')}</option>{tasks.filter(task => !meta.taskIds.includes(task.id)).map(task => <option key={task.id} value={task.id}>{task.key} {task.title}</option>)}
                </Select>
                <Button className="secondary-button" type="button" disabled={pending || !link} onClick={() => void run(async () => {
                  await command({ type: 'document.link', id: meta.id, taskId: link, linked: true })
                  setLink('')
                })}>{t('添加关联', 'Link task')}</Button>
              </div>}
            </div>
          </footer>}
        </>}
      </article>}
    </section>
    {history && selected && <Modal title={t('版本历史', 'Version history')} className="document-history-dialog" onClose={closeHistory}>
      <section className="document-history" aria-label={t('版本历史', 'Version history')}>
          <p className="document-history-description">{t('查看或恢复此文档的历史保存记录。', 'View or restore saved versions of this document.')}</p>
          <div className="document-history-feedback">
            <p className={failure ? 'team-error' : 'team-muted'} role={failure ? 'alert' : 'status'} data-feedback={failure ? 'error' : 'info'}>{failure || (stale ? t('有更新的版本。', 'A newer version is available.') : '')}</p>
            <Button type="button" variant="outline" size="sm" disabled={pending || (!stale && !failure)} data-layout-hidden={!stale && !failure || undefined}
              onClick={() => void run(async () => { await command({ type: 'document.open', id: selected.id }) })}>{t('重新加载文档', 'Reload document')}</Button>
          </div>
          <div className="document-history-layout">
            <div className="document-history-list" aria-label={t('选择版本', 'Select version')}>
              {selected.history.map(item => <Button type="button" className="document-history-item" key={item.revision}
                aria-pressed={previewRevision === item.revision} disabled={pending} onClick={() => { setRequestedVersion(item.revision) }}><span>{t('版本', 'Version')} {item.revision}{item.revision === selected.revision && !stale && !failure ? t(' · 当前版本', ' · Current version') : ''}</span><small>{new Date(item.createdAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')} · {item.authorName || t('作者信息不可用', 'Author unavailable')}</small></Button>)}
              {!selected.history.length && <p>{t('暂无历史版本。', 'No version history.')}</p>}
            </div>
            <div className="document-history-preview">
              <div className="document-history-preview-heading"><div><strong>{previewMetadata ? `${t('版本', 'Version')} ${previewMetadata.revision}` : t('版本预览', 'Version preview')}</strong>
                <p>{previewMetadata && `${new Date(previewMetadata.createdAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')} · ${previewMetadata.authorName || t('作者信息不可用', 'Author unavailable')}`}</p></div>
                <Button type="button" className="secondary-button" data-layout-hidden={!meta?.canEdit || previewRevision === undefined || previewRevision === selected.revision || undefined}
                  disabled={!meta?.canEdit || !version || version.revision === selected.revision || pending || !!stale || !!failure}
                  onClick={() => { if (version) void run(async () => {
                    await command({ type: 'document.restore', id: selected.id, revision: selected.revision, from: version.revision })
                    setRequestedVersion(undefined)
                  }) }}>{t('恢复为新版本', 'Restore as new version')}</Button>
              </div>
              <div className="document-history-load-status">
                <p className={currentPreview?.error ? 'team-error' : 'team-muted'} role={currentPreview?.error ? 'alert' : 'status'} data-feedback={currentPreview?.error ? 'error' : 'info'}>
                  {currentPreview?.error || (!version && previewMetadata ? <LoadingSkeleton label={t('正在加载版本…', 'Loading version…')} /> : '')}
                </p>
                <Button type="button" variant="outline" size="sm" disabled={!currentPreview?.error} data-layout-hidden={!currentPreview?.error || undefined}
                  onClick={() => { setPreview(undefined); setPreviewAttempt(value => value + 1) }}>{t('重试', 'Retry')}</Button>
              </div>
              {previewMetadata && <h3>{previewMetadata.title}</h3>}
              <div className="document-history-version-body" aria-busy={!!previewMetadata && !currentPreview}>
                {version && <DocumentContent api={api} format={selected.format} content={version.content} presentation={version.csvPresentation} />}
              </div>
            </div>
          </div>
        </section>
    </Modal>}
    {folderImport && <Modal title={t('上传文件夹', 'Upload folder')} onClose={closeFolderImport}>
      <form className="team-form" onSubmit={event => {
        event.preventDefault()
        if (pending) return
        void run(async () => {
          const result = await api.workspaceCommand({ type: 'document.importTree', spaceId, collectionId, parentId: folderImport.parentId, files: folderImport.files })
          setFolderImport(undefined)
          finishImport(result.id, result.document?.title ?? folderImport.files[0].path.split('/')[0], folderImport.parentId)
        })
      }}>
        <p>{t(`将导入「${folderImport.files[0].path.split('/')[0]}」中的 ${folderImport.files.length} 个文件，并保留文件夹层级。`,
          `Import ${folderImport.files.length} files from “${folderImport.files[0].path.split('/')[0]}” and keep their folder structure.`)}</p>
        <p className="team-muted">{t('支持 UTF-8 Markdown、TXT 和 CSV，空文件夹会跳过。导入出错时不会写入任何文件。', 'Supports UTF-8 Markdown, TXT, and CSV. Empty folders are skipped. If an error occurs, no files are imported.')}</p>
        <ul className="document-import-files" aria-label={t('待导入文件', 'Files to import')}>{folderImport.files.slice(0, 8).map(file => <li key={file.path}>{file.path}</li>)}</ul>
        {folderImport.files.length > 8 && <p className="team-muted">{t(`以及另外 ${folderImport.files.length - 8} 个文件`, `And ${folderImport.files.length - 8} more files`)}</p>}
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" data-initial-focus disabled={pending} onClick={closeFolderImport}>{t('取消', 'Cancel')}</Button><Button type="submit" className="team-primary" disabled={pending}>{pending ? t('正在导入…', 'Importing…') : t('导入文件夹', 'Import folder')}</Button></div>
      </form>
    </Modal>}
    {searchOpen && <DocumentSearchDialog api={api} snapshot={snapshot} initialQuery={query} close={() => setSearchOpen(false)} choose={chooseSearchResult} />}
    {collectionEditor && <Modal title={collectionEditor.kind === 'rename' ? t('重命名文档集', 'Rename collection') : t('新建文档集', 'New collection')} onClose={() => { if (!pending) closeCollectionEditor() }}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); saveCollection() }}>
        <label>{t('名称', 'Name')}<Input data-initial-focus disabled={pending} maxLength={documentCollectionNameLimit} value={collectionEditor.name} onChange={event => setCollectionEditor({ ...collectionEditor, name: event.target.value })} placeholder={t('为此文档集命名', 'Name this collection')} /></label>
        <small>{collectionEditor.name.length}/{documentCollectionNameLimit}</small>
        {collectionEditor.kind === 'create' && !spaceId && writableSpaces.length > 1 && <label>{t('目标空间', 'Destination space')}
          <Select aria-label={t('目标空间', 'Destination space')} value={editorSpace?.id ?? ''} disabled={pending}
            onChange={event => setCollectionEditor({ ...collectionEditor, spaceId: event.target.value || undefined })}>
            <option value="">{t('请选择空间', 'Select a space')}</option>
            {writableSpaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </label>}
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={closeCollectionEditor}>{t('取消', 'Cancel')}</Button><Button type="submit" className="team-primary" disabled={pending || !canSaveCollection}>{collectionEditor.kind === 'rename' ? t('保存', 'Save') : t('创建', 'Create')}</Button></div>
      </form>
    </Modal>}
    {deleteCollection && collection && <Modal title={t('删除空文档集', 'Delete empty collection')} onClose={() => { if (!pending) setDeleteCollection(false) }}>
      <div className="team-form"><p>{t(`确定删除空文档集「${collection.name}」？`, `Delete the empty collection “${collection.name}”?`)}</p>{failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setDeleteCollection(false)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" className="team-danger" disabled={pending || records.length > 0} onClick={() => void run(async () => {
            await api.workspaceCommand({ type: 'document.collectionDelete', id: collection.id }); setDeleteCollection(false); onSelect(null)
          })}>{t('删除文档集', 'Delete collection')}</Button></div></div>
    </Modal>}
    {creating && <Modal title={creating.uploaded ? t('上传文档', 'Upload document') : t('新建文档', 'New document')} onClose={closeDocumentCreate}>
      <form id={formId} className="team-form" onSubmit={event => {
        event.preventDefault()
        if (pending || (!creating.uploaded && !confirmLeave())) return
        void run(async () => {
          const { title, format, content, parentId, uploaded } = creating
          if (format === 'csv') parseCsv(content)
          const result = await api.workspaceCommand({ type: 'document.create', spaceId, collectionId, parentId, title, format, content: format === 'folder' ? '' : content })
          setCreating(undefined)
          if (uploaded) finishImport(result.id, result.document?.title ?? title, parentId)
          else onSelect(result.id ?? null, collectionId)
        })
      }}>
        <label>{t('名称', 'Name')}<Input data-initial-focus required maxLength={160} value={creating.title} onChange={event => setCreating({ ...creating, title: event.target.value })} /></label>
        <label>{t('格式', 'Format')}<Select value={creating.format} onChange={event => setCreating({ ...creating, format: event.target.value as DocumentFormat })}>
          {Object.entries(formats).map(([key, [chinese, english]]) => <option key={key} value={key}>{t(chinese, english)}</option>)}</Select></label>
        {creating.format !== 'folder' && <DocumentEditor key={creating.format} value={creating.content} format={creating.format} rows={6}
          change={content => setCreating({ ...creating, content })} />}
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={closeDocumentCreate}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" className="team-primary" disabled={pending}>{pending ? t('正在保存…', 'Saving…') : creating.uploaded ? t('上传', 'Upload') : t('创建', 'Create')}</Button></div>
      </form>
    </Modal>}
    {inDocumentTask && taskContext && <div ref={taskPanel} tabIndex={-1} className="document-task-detail">
      <TaskDetails key={inDocumentTask.id} api={api} task={inDocumentTask} context={taskContext} close={closeDocumentTask}
        onDeleted={closeDocumentTask} openTask={openTask} openChat={openTaskChat} newTaskChat={newTaskChat} runTask={runTask}
        sendKey={sendKey} branchShortcut={branchShortcut}
        openDocument={id => id === documentId ? closeDocumentTask() : openDocument(id)} openTaskLink={openTaskLink} openMove={openMoveTask}
        expanded={taskExpanded} toggleExpanded={() => setTaskExpanded(value => !value)} />
    </div>}
    {newTask && taskDraftDocument && (fullTaskForm && space && taskContext ? <TaskForm key={taskDraftDocument.id}
      dialogTitle={t('从文档创建任务', 'Create task from document')} sourceDocumentTitle={meta?.title ?? taskDraftDocument.title}
      api={api} space={space} context={taskContext} allowAttachmentDraft allowCreateAnother close={() => setNewTask(undefined)}
      saved={id => { setTaskExpanded(false); openDocumentTask(id) }}
      onAgentDraft={async request => { await draftTaskWithAgent(space.id, request, taskDraftDocument); setNewTask(undefined) }}
      onSubmitTask={async (input, attachmentDraft) => {
        const result = await api.workspaceCommand({ type: 'document.createTask', id: taskDraftDocument.id, spaceId: space.id, input, requestId: taskRequestId.current, attachmentDraft })
        if (!result.id) throw new Error(t('创建任务失败。', 'The task could not be created.'))
        taskRequestId.current = crypto.randomUUID()
        return result.id
      }} /> : <Modal title={t('从文档创建任务', 'Create task from document')} onClose={() => { if (!pending) { setNewTask(undefined); setFailure('') } }}>
      <form className="team-form" onSubmit={event => {
        event.preventDefault()
        void run(async () => {
          const result = await api.workspaceCommand({ type: 'document.createTask', id: taskDraftDocument.id, title: newTask.title, description: newTask.description })
          setNewTask(undefined)
          if (result.id) openDocumentTask(result.id)
        })
      }}>
        <p className="team-muted">{t(`新任务将关联到「${taskDraftDocument.title}」。`, `The new task will be linked to “${taskDraftDocument.title}”.`)}</p>
        <label>{t('任务标题', 'Task title')}<Input data-initial-focus required maxLength={200} value={newTask.title} onChange={event => setNewTask({ ...newTask, title: event.target.value })} /></label>
        <label>{t('描述', 'Description')}<Textarea rows={4} maxLength={24000} value={newTask.description} onChange={event => setNewTask({ ...newTask, description: event.target.value })} /></label>
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setNewTask(undefined)}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" className="team-primary" disabled={pending}>{pending ? t('正在创建…', 'Creating…') : t('创建任务', 'Create task')}</Button></div>
      </form>
    </Modal>)}
    {forwarding && selected && <ResourceForwardDialog api={api} snapshot={snapshot} resource={{ kind: 'document', id: selected.id }}
      close={() => setForwarding(false)} sent={() => setForwarded(true)} />}
    {linkTask && <Modal title={t('添加到任务', 'Add to task')} onClose={() => { if (!pending) closeLinkTask() }}>
      <form className="team-form" onSubmit={event => {
        event.preventDefault()
        if (pending || !linkingDocument || !targetTask) return
        void run(async () => {
          const { document } = await api.workspaceCommand({ type: 'document.link', id: linkingDocument.id, taskId: targetTask.id, linked: true })
          if (document) setRecord(current => current?.id === document.id ? document : current)
          closeLinkTask()
          setDocumentNotice(t(`已将「${linkingDocument.title}」添加到 ${targetTask.key}。`, `Added “${linkingDocument.title}” to ${targetTask.key}.`))
        })
      }}>
        {linkingDocument && <p className="team-muted document-link-target">{linkingDocument.title}</p>}
        {linkableTasks.length > 0 ? <label>{t('选择要关联的任务', 'Select a task to link')}
          <Select data-initial-focus aria-label={t('选择要关联的任务', 'Select a task to link')} disabled={pending}
            value={linkTask.taskId} onChange={event => setLinkTask({ ...linkTask, taskId: event.target.value })}>
            <option value="">{t('选择任务', 'Select task')}</option>
            {linkableTasks.map(task => <option key={task.id} value={task.id}>{task.key} {task.title}</option>)}
          </Select>
        </label> : <p className="team-muted">{t('没有可关联的任务。', 'There are no tasks available to link.')}</p>}
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions">
          <Button type="button" variant="outline" disabled={pending} onClick={closeLinkTask}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" variant="primary" disabled={pending || !targetTask}>{t('添加', 'Add')}</Button>
        </div>
      </form>
    </Modal>}
    {treeAction && <Modal title={treeAction.kind === 'rename' ? t('重命名文档', 'Rename document') : treeAction.kind === 'move' ? t('移动文档', 'Move document') : t('删除文档', 'Delete document')} onClose={() => { if (!pending) setTreeAction(undefined) }}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); if (pending) return; void run(async () => {
        const item = treeAction.record
        if (treeAction.kind === 'rename') {
          const opened = await api.workspaceCommand({ type: 'document.open', id: item.id })
          if (!opened.document) throw new Error(t('无法打开文档。', 'The document could not be opened.'))
          if (opened.document.revision !== item.revision) throw new Error(t('文档已更新，请关闭对话框后重试。', 'The document has changed. Close this dialog and try again.'))
          const result = await api.workspaceCommand({ type: 'document.save', id: item.id, revision: opened.document.revision, title: treeName, content: opened.document.content, csvPresentation: opened.document.csvPresentation })
          if (item.id === selectedId && result.document) setRecord(result.document)
        } else if (treeAction.kind === 'move') {
          const result = snapshot.workspace.supportsDocumentRelocation
            ? await api.workspaceCommand({ type: 'document.relocate', id: item.id, expectedTree: treeAction.expectedTree, destination: { spaceId: moveSpace || null, collectionId: moveCollection || null, parentId: treeTarget || null } })
            : await api.workspaceCommand({ type: 'document.move', id: item.id, parentId: treeTarget || undefined })
          if (selectedId && treeAction.expectedTree.some(stamp => stamp.id === selectedId) && (item.spaceId ?? '') !== moveSpace) {
            openLibrary(moveSpace || null, { documentId: selectedId })
          }
          if (item.id === selectedId && result.document) setRecord(result.document)
          setDocumentNotice(t(`已移动「${item.title}」。`, `Moved “${item.title}”.`))
        } else {
          await api.workspaceCommand({ type: 'document.delete', id: item.id })
          if (item.id === selectedId) onSelect(null, collectionId)
        }
        setTreeAction(undefined)
      }) }}>
        {treeAction.kind === 'rename' && <label>{t('名称', 'Name')}<Input data-initial-focus required maxLength={160} value={treeName} onChange={event => setTreeName(event.target.value)} /></label>}
        {treeAction.kind === 'move' && <><p>{t(`为「${treeAction.record.title}」选择位置，下级文档将一同移动。`, `Choose a destination for “${treeAction.record.title}”. Its child documents will move with it.`)}</p>
          {snapshot.workspace.supportsDocumentRelocation && <>
            <label>{t('目标文档库', 'Destination library')}<Select data-initial-focus aria-label={t('目标文档库', 'Destination library')} disabled={pending} value={moveSpace} onChange={event => { setMoveSpace(event.target.value); setMoveCollection(''); setTreeTarget('') }}><option value="">{t('我的文档', 'My documents')}</option>{snapshot.workspace.spaces.filter(spaceWritable).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
            {moveSpace && <label>{t('目标文档集', 'Destination collection')}<Select aria-label={t('目标文档集', 'Destination collection')} disabled={pending} value={moveCollection} onChange={event => { setMoveCollection(event.target.value); setTreeTarget('') }}><option value="">{t('空间文档', 'Space documents')}</option>{(snapshot.workspace.documentCollections ?? []).filter(item => item.spaceId === moveSpace && item.canEdit).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>}
            {moveSpace !== (treeAction.record.spaceId ?? '') && <p className="team-muted">{t('移动后，文档将按目标文档库的权限开放。已关联任务的文档须先解除关联。', 'The destination library will control access. Unlink any tasks before moving the document.')}</p>}
          </>}
          <label>{t('搜索位置', 'Search locations')}<Input data-initial-focus={!snapshot.workspace.supportsDocumentRelocation || undefined} disabled={pending} value={treeQuery} onChange={event => setTreeQuery(event.target.value)} placeholder={t('搜索文档或文件夹', 'Search for documents or folders')} /></label>
          <label>{t('目标位置', 'Destination')}<Select aria-label={t('目标位置', 'Destination')} disabled={pending} value={treeTarget} onChange={event => setTreeTarget(event.target.value)}>
            <option value="">{t('文档库根目录', 'Library root')}</option>{(snapshot.workspace.supportsDocumentRelocation ? (snapshot.workspace.documents ?? []).filter(folder => (folder.spaceId ?? '') === moveSpace && (folder.collectionId ?? '') === moveCollection && folder.canEdit && (folder.format === 'folder' || folder.format === 'markdown')) : folders).filter(folder => !treeInvalid.has(folder.id) && (folder.title.toLowerCase().includes(treeQuery.toLowerCase().trim()) || folder.id === treeTarget)).map(folder => <option key={folder.id} value={folder.id}>{folder.title}</option>)}
          </Select></label></>}
        {treeAction.kind === 'delete' && <p>{t(`删除「${treeAction.record.title}」及其版本历史？`, `Delete “${treeAction.record.title}” and its version history?`)}</p>}
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setTreeAction(undefined)}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" className="team-primary" disabled={pending || (treeAction.kind === 'move' && treeTarget === (treeAction.record.parentId ?? '') && moveSpace === (treeAction.record.spaceId ?? '') && moveCollection === (treeAction.record.collectionId ?? ''))}>{treeAction.kind === 'rename' ? t('保存', 'Save') : treeAction.kind === 'move' ? t('移动', 'Move') : t('删除', 'Delete')}</Button></div>
      </form>
    </Modal>}
    {deleteConfirm && selected && <Modal title={t('删除文档', 'Delete document')} onClose={() => { if (!pending) setDeleteConfirm(false) }}>
      <p>{t(`删除「${selected.title}」及其版本历史？`, `Delete “${selected.title}” and its version history?`)}</p>
      {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setDeleteConfirm(false)}>{t('取消', 'Cancel')}</Button>
        <Button type="button" className="team-primary" disabled={pending} onClick={() => void run(async () => {
          await command({ type: 'document.delete', id: selected.id })
          setDeleteConfirm(false)
          onSelect(null, collectionId)
        })}>{t('删除文档', 'Delete document')}</Button></div>
    </Modal>}
  </section>
}






