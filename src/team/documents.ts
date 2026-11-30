import type { SpaceRole } from '../shared/workspace-access.js'
import { randomUUID } from 'node:crypto'
import { documentCollectionNameLimit, documentImportDepthLimit, documentImportFileLimit, documentImportTotalLimit, documentLimit } from '../shared/documents.js'
import { parseCsv } from '../shared/csv.js'
import { createSearchMatcher, searchExcerpt } from '../shared/document-search.js'
import type { CsvPresentation, DocumentCommand, DocumentResult, DocumentSummary, DocumentVersion, OpenDocument } from '../shared/documents.js'

export interface DocumentCollectionRecord { id: string; organizationId: string; spaceId: string; name: string; createdAt: number; updatedAt: number }

export interface DocumentRecord extends Omit<DocumentSummary, 'canEdit'> {
  organizationId: string
  ownerId: string
  versions: DocumentVersion[]
}

export interface DocumentAccess {
  actor: string
  actorName?: string
  organizationId: string
  space: (id: string) => { role: SpaceRole; archived: boolean } | undefined
  taskInSpace: (taskId: string, spaceId: string) => boolean
}

function check(value: unknown, message = '文档不存在或你没有访问权限。'): asserts value {
  if (!value) throw new Error(message)
}

function readable(record: DocumentRecord, access: DocumentAccess) {
  return record.organizationId === access.organizationId &&
    (record.spaceId ? !!access.space(record.spaceId) : record.ownerId === access.actor)
}

function writable(record: DocumentRecord, access: DocumentAccess) {
  if (!record.spaceId) return record.ownerId === access.actor
  const space = access.space(record.spaceId)
  return !!space && !space.archived && space.role !== 'guest'
}

function summary(record: DocumentRecord, access: DocumentAccess): DocumentSummary {
  const { id, spaceId, parentId, collectionId, title, format, revision, updatedAt } = record
  const latest = record.versions[0]
  const updatedByName = record.updatedByName || (latest?.revision === record.revision && latest.createdAt === updatedAt ? latest.authorName : undefined)
  const taskIds = spaceId ? record.taskIds.filter(id => access.taskInSpace(id, spaceId)) : []
  const createdTaskIds = record.createdTaskIds?.filter(id => taskIds.includes(id))
  return {
    id, spaceId, parentId, collectionId, title, format, revision, updatedAt, ...(updatedByName ? { updatedByName } : {}), canEdit: writable(record, access),
    taskIds, ...(createdTaskIds?.length ? { createdTaskIds } : {}),
  }
}

function opened(record: DocumentRecord, access: DocumentAccess): OpenDocument {
  return {
    ...summary(record, access),
    content: record.versions[0].content,
    csvPresentation: record.versions[0].csvPresentation,
    history: record.versions.map(({ revision, title, createdAt, authorName }) => ({ revision, title, createdAt, ...(authorName ? { authorName } : {}) })),
  }
}

export function documentIndex(records: DocumentRecord[], access: DocumentAccess): DocumentSummary[] {
  return records.filter(record => readable(record, access)).map(record => summary(record, access))
}

export function linkCreatedDocumentTask(records: DocumentRecord[], access: DocumentAccess, id: string, taskId: string) {
  documentCommand(records, access, { type: 'document.link', id, taskId, linked: true })
  const record = records.find(item => item.id === id)!
  record.createdTaskIds = [...new Set([...(record.createdTaskIds ?? []), taskId])]
}

function validPresentation(value: unknown, format: string): CsvPresentation | undefined {
  if (value === undefined) return undefined
  check(format === 'csv' && value && typeof value === 'object' && !Array.isArray(value), '表格格式无效。')
  const input = value as CsvPresentation
  check(input.version === 1 && input.cells && typeof input.cells === 'object' && !Array.isArray(input.cells), '表格格式无效。')
  const entries = Object.entries(input.cells)
  check(entries.length <= 2020, '单元格格式过多。')
  const cells: CsvPresentation['cells'] = {}
  for (const [key, style] of entries) {
    const match = /^(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(key)
    check(match && Number(match[1]) <= 100 && Number(match[2]) < 20 && style && typeof style === 'object' && !Array.isArray(style), '单元格格式无效。')
    check(Object.keys(style).every(name => name === 'bold' || name === 'align') && (style.bold === undefined || typeof style.bold === 'boolean') && (style.align === undefined || ['left', 'center', 'right'].includes(style.align)), '单元格格式无效。')
    if (style.bold || (style.align && style.align !== 'left')) cells[key] = { ...(style.bold ? { bold: true } : {}), ...(style.align && style.align !== 'left' ? { align: style.align } : {}) }
  }
  return Object.keys(cells).length ? { version: 1, cells } : undefined
}

function appendVersion(record: DocumentRecord, access: DocumentAccess, title: unknown, content: unknown, presentation?: unknown) {
  check(typeof title === 'string' && title.trim() && title.length <= 160 && !title.includes('\0'), '请输入有效的标题。')
  check(typeof content === 'string' && content.length <= documentLimit && !content.includes('\0'), '内容无效或超出大小限制。')
  if (record.format === 'folder') check(!content, '文件夹不能存储正文。')
  const previous = record.versions[0]
  const csvPresentation = validPresentation(presentation, record.format)
  if (previous?.title === title.trim() && previous.content === content && JSON.stringify(previous.csvPresentation ?? null) === JSON.stringify(csvPresentation ?? null)) return
  const version: DocumentVersion = { revision: record.revision + 1, title: title.trim(), content, createdAt: Math.max(Date.now(), record.updatedAt + 1),
    ...(access.actorName ? { authorName: access.actorName } : {}), ...(csvPresentation ? { csvPresentation } : {}) }
  record.title = version.title
  record.revision = version.revision
  record.updatedAt = version.createdAt
  record.updatedByName = access.actorName || undefined
  record.versions = [version, ...record.versions].slice(0, 30)
}

function validParent(records: DocumentRecord[], access: DocumentAccess, owner: DocumentRecord, parentId?: string) {
  if (parentId === undefined) return
  const parent = records.find(record => record.id === parentId)
  check(parent && readable(parent, access) && writable(parent, access) && parent.spaceId === owner.spaceId && parent.collectionId === owner.collectionId && (parent.format === 'folder' || parent.format === 'markdown') &&
    (owner.spaceId !== undefined || parent.ownerId === owner.ownerId),
    '请选择同一个文档库中的文件夹或 Markdown 文档。')
  const seen = new Set([owner.id])
  let ancestor: DocumentRecord | undefined = parent
  while (ancestor) {
    check(!seen.has(ancestor.id), '不能移动到自身或下级文档。')
    seen.add(ancestor.id)
    const nextId: string | undefined = ancestor.parentId
    ancestor = records.find(record => record.id === nextId)
  }
}

export function documentCollectionIndex(collections: DocumentCollectionRecord[], access: DocumentAccess): import('../shared/documents.js').DocumentCollection[] {
  return collections.flatMap(collection => {
    const space = collection.organizationId === access.organizationId && access.space(collection.spaceId)
    return space ? [{ id: collection.id, spaceId: collection.spaceId, name: collection.name, createdAt: collection.createdAt, updatedAt: collection.updatedAt, canEdit: !space.archived && space.role !== 'guest' }] : []
  })
}

function collectionName(collections: DocumentCollectionRecord[], organizationId: string, spaceId: string, value: unknown, currentId?: string): string {
  check(typeof value === 'string' && value.length <= documentCollectionNameLimit && !value.includes('\0'), '集合名称无效。')
  const name = value.trim()
  check(name, '请输入集合名称。')
  check(!collections.some(item => item.organizationId === organizationId && item.spaceId === spaceId && item.id !== currentId &&
    item.name.toLowerCase() === name.toLowerCase()), '此空间已有同名文档集。')
  return name
}

export function documentCommand(records: DocumentRecord[], access: DocumentAccess, command: DocumentCommand, collections: DocumentCollectionRecord[] = []): DocumentResult & { id?: string } {
  if (command.type === 'document.search') {
    check(typeof command.query === 'string' && command.query.length <= 200 && !command.query.includes('\0') && !!command.query.trim(), '请输入有效的搜索内容。')
    const scope = command.spaceId
    if (scope !== undefined) check(typeof scope === 'string' && !!access.space(scope), '文档搜索范围不可用。')
    const matcher = createSearchMatcher(command.query.trim())
    const items: NonNullable<DocumentResult['documentSearch']>['items'] = []
    let scanned = 0, characters = 0, truncated = false
    for (const record of records) {
      if ((scope !== undefined && record.spaceId !== scope) || !readable(record, access) || record.format === 'folder') continue
      const content = record.versions[0]?.content ?? ''
      if (scanned >= 1000 || characters + content.length > 2_000_000 || items.length >= 50) { truncated = true; break }
      scanned++; characters += content.length
      const range = matcher.range(content)
      if (!range) continue
      const excerpt = searchExcerpt(content, range)
      items.push({ id: record.id, title: record.title, spaceId: record.spaceId, collectionId: record.collectionId, excerpt })
    }
    return { documentSearch: { items, truncated } }
  }
  if (command.type === 'document.relocate') {
    const root = records.find(item => item.id === command.id)
    check(root && readable(root, access) && writable(root, access), '文档不存在或你没有访问权限。')
    const dest = command.destination
    check(dest && typeof dest === 'object' && !Array.isArray(dest) && (dest.spaceId === null || typeof dest.spaceId === 'string' && !!dest.spaceId) && (dest.collectionId === null || typeof dest.collectionId === 'string' && !!dest.collectionId) && (dest.parentId === null || typeof dest.parentId === 'string' && !!dest.parentId), '目标文档库无效。')
    const spaceId = dest.spaceId ?? undefined, collectionId = dest.collectionId ?? undefined, parentId = dest.parentId ?? undefined
    if (spaceId) { const space = access.space(spaceId); check(space && !space.archived && space.role !== 'guest', '目标空间不可写。') }
    if (collectionId) check(spaceId && collections.some(item => item.id === collectionId && item.organizationId === access.organizationId && item.spaceId === spaceId), '目标文档集不可用。')
    const children = new Map<string, DocumentRecord[]>()
    for (const record of records) if (record.parentId) { const list = children.get(record.parentId) ?? []; list.push(record); children.set(record.parentId, list) }
    const tree: DocumentRecord[] = [], stack = [root], seen = new Set<string>()
    while (stack.length) {
      const record = stack.pop()!
      check(!seen.has(record.id) && tree.length < 1000 && readable(record, access) && writable(record, access) && record.spaceId === root.spaceId && record.collectionId === root.collectionId && (record.spaceId !== undefined || record.ownerId === root.ownerId), '文档树无效或不可访问。')
      seen.add(record.id); tree.push(record); stack.push(...(children.get(record.id) ?? []))
    }
    check(Array.isArray(command.expectedTree) && command.expectedTree.length === tree.length && command.expectedTree.length <= 1000, '文档树已变更，请刷新后重试。')
    const stamps = new Map(command.expectedTree.map(item => [item?.id, item]))
    check(stamps.size === tree.length && tree.every(record => { const stamp = stamps.get(record.id); return stamp && stamp.revision === record.revision && stamp.updatedAt === record.updatedAt && stamp.parentId === record.parentId && stamp.spaceId === record.spaceId && stamp.collectionId === record.collectionId }), '文档树已变更，请刷新后重试。')
    check(!parentId || !seen.has(parentId), '不能移动到自身或下级文档。')
    if (spaceId !== root.spaceId) check(tree.every(record => !record.taskIds.length), '请先解除文档树中的任务关联。')
    const proposed = { ...root, spaceId, collectionId, ownerId: spaceId ? root.ownerId : access.actor }
    validParent(records, access, proposed, parentId)
    if (spaceId === root.spaceId && collectionId === root.collectionId && parentId === root.parentId) return { id: root.id, document: opened(root, access) }
    for (const record of tree) {
      record.spaceId = spaceId; record.collectionId = collectionId
      if (!spaceId) record.ownerId = access.actor
      if (record.id === root.id) record.parentId = parentId
      record.updatedAt = Math.max(Date.now(), record.updatedAt + 1)
      record.updatedByName = access.actorName || undefined
    }
    return { id: root.id, document: opened(root, access) }
  }
  if (command.type === 'document.collectionCreate') {
    const space = access.space(command.spaceId)
    check(space && !space.archived && space.role !== 'guest', '空间不可写或你没有操作权限。')
    const name = collectionName(collections, access.organizationId, command.spaceId, command.name)
    check(collections.filter(item => item.organizationId === access.organizationId && item.spaceId === command.spaceId).length < 100, '集合数量已达上限。')
    const now = Date.now(), id = randomUUID()
    collections.push({ id, organizationId: access.organizationId, spaceId: command.spaceId, name, createdAt: now, updatedAt: now })
    return { id }
  }
  if (command.type === 'document.collectionRename' || command.type === 'document.collectionDelete') {
    const collection = collections.find(item => item.id === command.id && item.organizationId === access.organizationId)
    const space = collection && access.space(collection.spaceId)
    check(collection && space && !space.archived && space.role !== 'guest', '集合不可用或你没有操作权限。')
    if (command.type === 'document.collectionDelete') {
      check(!records.some(record => record.organizationId === access.organizationId && record.collectionId === collection.id), '请先移除集合中的所有文档。')
      collections.splice(collections.indexOf(collection), 1)
      return {}
    }
    const name = collectionName(collections, access.organizationId, collection.spaceId, command.name, collection.id)
    if (collection.name !== name) { collection.name = name; collection.updatedAt = Math.max(Date.now(), collection.updatedAt + 1) }
    return { id: collection.id }
  }
  if (command.type === 'document.importTree') {
    check(Array.isArray(command.files) && command.files.length > 0 && command.files.length <= documentImportFileLimit, '文件夹必须包含 1 至 200 个支持的文件。')
    let total = 0
    let root: string | undefined
    const paths = new Set<string>()
    const prepared = command.files.map(file => {
      check(file && typeof file.path === 'string' && typeof file.content === 'string', '导入文件无效。')
      const parts = file.path.split('/')
      check(parts.length >= 2 && parts.length <= documentImportDepthLimit + 1 && parts.every(part => !!part.trim() && part.trim() === part && part.length <= 160 && part !== '.' && part !== '..' && !/[\\\0]/.test(part)), '文件路径无效或层级过深。')
      root ??= parts[0]
      check(root === parts[0], '一次只能导入一个文件夹。')
      const pathKey = file.path.toLocaleLowerCase('en-US')
      check(!paths.has(pathKey), '文件夹中存在重复路径。'); paths.add(pathKey)
      const ext = parts.at(-1)!.split('.').at(-1)?.toLowerCase()
      const format: 'csv' | 'text' | 'markdown' | undefined = ext === 'csv' ? 'csv' : ext === 'txt' ? 'text' : ext === 'md' || ext === 'markdown' ? 'markdown' : undefined
      check(format, '文件夹仅支持 Markdown、TXT 和 CSV 文件。')
      check(file.content.length <= documentLimit && !file.content.includes('\0'), '导入文件内容无效或超出大小限制。')
      total += file.content.length
      check(total <= documentImportTotalLimit, '文件夹内容总量超出限制。')
      if (format === 'csv') parseCsv(file.content)
      return { parts, content: file.content, format }
    })
    const staged = [...records]
    const directories = new Map<string, string>()
    let rootId = ''
    for (const file of prepared) {
      let parentId = command.parentId
      for (let i = 0; i < file.parts.length - 1; i++) {
        const path = file.parts.slice(0, i + 1).join('/')
        let id = directories.get(path)
        if (!id) {
          check(directories.size < 500, '文件夹数量超出限制。')
          id = documentCommand(staged, access, { type: 'document.create', spaceId: command.spaceId, collectionId: command.collectionId, parentId, title: file.parts[i], format: 'folder', content: '' }, collections).id!
          directories.set(path, id)
          if (i === 0) rootId = id
        }
        parentId = id
      }
      documentCommand(staged, access, { type: 'document.create', spaceId: command.spaceId, collectionId: command.collectionId, parentId, title: file.parts.at(-1)!, format: file.format, content: file.content }, collections)
    }
    records.push(...staged.slice(records.length))
    return { id: rootId, document: opened(records.find(record => record.id === rootId)!, access) }
  }
  if (command.type === 'document.create') {
    check(['markdown', 'text', 'csv', 'folder'].includes(command.format), '文档格式无效。')
    check(command.spaceId === undefined || (typeof command.spaceId === 'string' && !!command.spaceId))
    const parent = command.parentId ? records.find(item => item.id === command.parentId) : undefined
    const collectionId = command.collectionId === undefined ? parent?.collectionId : command.collectionId
    if (collectionId !== undefined) {
      check(typeof collectionId === 'string' && !!collectionId && !!command.spaceId && collections.some(item => item.id === collectionId && item.organizationId === access.organizationId && item.spaceId === command.spaceId), '集合不存在或不属于此空间。')
    }
    const record: DocumentRecord = {
      collectionId, id: randomUUID(), organizationId: access.organizationId, ownerId: access.actor, spaceId: command.spaceId,
      parentId: command.parentId, title: '', format: command.format, updatedAt: 0, revision: 0, taskIds: [], versions: [],
    }
    check(writable(record, access))
    validParent(records, access, record, command.parentId)
    appendVersion(record, access, command.title, command.content)
    records.push(record)
    return { id: record.id, document: opened(record, access) }
  }
  const record = records.find(item => item.id === command.id)
  check(record && readable(record, access))
  if (command.type === 'document.open') return { document: opened(record, access) }
  if (command.type === 'document.version') {
    const documentVersion = record.versions.find(version => version.revision === command.revision)
    check(documentVersion, '找不到该版本。')
    return { documentVersion }
  }
  check(writable(record, access))
  switch (command.type) {
    case 'document.save':
    case 'document.restore': {
      check(command.revision === record.revision, '文档已有新版本。请保留你的修改，刷新文档后再保存。')
      if (command.type === 'document.save') {
        const current = record.versions[0]
        if (command.csvPresentation === undefined && current.csvPresentation) check(command.content === current.content, '请使用支持单元格格式的编辑器保存此表格。')
        appendVersion(record, access, command.title, command.content, command.csvPresentation ?? current.csvPresentation)
      }
      else {
        const previous = record.versions.find(version => version.revision === command.from)
        check(previous, '找不到该版本。')
        appendVersion(record, access, previous.title, previous.content, previous.csvPresentation)
      }
      break
    }
    case 'document.move':
      validParent(records, access, record, command.parentId)
      if (record.parentId !== command.parentId) {
        record.parentId = command.parentId
        record.updatedAt = Math.max(Date.now(), record.updatedAt + 1)
        record.updatedByName = access.actorName || undefined
      }
      break
    case 'document.link':
      check(record.format !== 'folder' && record.spaceId && access.taskInSpace(command.taskId, record.spaceId), '请选择同一空间中的任务。')
      check(typeof command.linked === 'boolean', '关联状态无效。')
      record.taskIds = command.linked ? [...new Set([...record.taskIds, command.taskId])] : record.taskIds.filter(id => id !== command.taskId)
      if (!command.linked && record.createdTaskIds) record.createdTaskIds = record.createdTaskIds.filter(id => id !== command.taskId)
      break
    case 'document.delete':
      check(!records.some(child => child.parentId === record.id), '请先移动或删除此文档中的内容。')
      records.splice(records.indexOf(record), 1)
      return {}
    default: throw new Error('文档操作无效。')
  }
  return { id: record.id, document: opened(record, access) }
}

