import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { useTaskStatusLanguage } from './task-status-language'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Checkbox } from './ui-kit/Checkbox'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FileText, Folder, ListTodo, Lock, Search, UserRound, X } from './ui-kit/icons'
import type { Conversation } from '../../shared/assistant'
import { parseTaskDeepLink } from '../../shared/task-deep-link'
import type { DocumentSummary, DocumentVersion } from '../../shared/documents'
import type { UiLanguage } from '../../shared/ui-language'
import { createSearchMatcher } from '../../shared/document-search'
import { Modal } from './Modal'
import { statusName } from './project-ui'
import { formatError, useWorkspaceAction } from './workspace-ui'
import './document-context-picker.css'

type PickerProps = { api: AssistantApi; snapshot: Snapshot; close: () => void }
type DocumentReference = Pick<DocumentVersion, 'title' | 'revision' | 'content'>
type SelectedDocument = Omit<DocumentReference, 'content'> & { id: string; location: string }
const documentSelectionLimit = 20

export function documentContextText(document: DocumentReference, language: UiLanguage) {
  const boundary = '────'
  const title = language === 'en' ? `Reference document “${document.title}” (version ${document.revision})`
    : `参考文档《${document.title}》（版本 ${document.revision}）`
  return [title, boundary, document.content, boundary].join('\n')
}

export function DocumentContextPicker({ api, snapshot, close, insert }: PickerProps & {
  insert: (documents: DocumentReference[]) => void
}) {
  const { t } = useUiLanguage()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<SelectedDocument[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const searchInput = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const { pending, error, run, clearError } = useWorkspaceAction()
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const spaces = snapshot.workspace.spaces.filter(space => !!space.role)
  const visibleSpaces = new Set(spaces.map(space => space.id))
  const documents = (snapshot.workspace.documents ?? []).filter(record => !record.spaceId || visibleSpaces.has(record.spaceId))
  const libraries = [{ name: t('我的文档', 'My documents'), id: undefined, private: false },
    ...spaces.map(space => ({ name: space.name, id: space.id, private: space.visibility === 'private' }))]
  const collections = (snapshot.workspace.documentCollections ?? []).filter(item => visibleSpaces.has(item.spaceId))
  const collectionNames = new Map(collections.map(item => [item.id, item.name]))
  const libraryName = (record: DocumentSummary) => libraries.find(library => library.id === record.spaceId)?.name ?? t('空间文档', 'Space documents')
  const byId = new Map(documents.map(record => [record.id, record]))
  function path(record: DocumentSummary) {
    const parts = [record.title], visited = new Set([record.id])
    let parentId = record.parentId
    while (parentId && !visited.has(parentId)) {
      const parent = byId.get(parentId)
      if (!parent || parent.spaceId !== record.spaceId || parent.collectionId !== record.collectionId) break
      visited.add(parentId); parts.unshift(parent.title); parentId = parent.parentId
    }
    return [libraryName(record), record.collectionId ? collectionNames.get(record.collectionId) : undefined, ...parts].filter(Boolean).join(' / ')
  }
  const query = search.trim()
  const matcher = createSearchMatcher(query)
  const matches = query ? documents.filter(record => record.format !== 'folder' && matcher.matches(path(record))) : []
  const usable = new Set(documents.filter(record => record.format !== 'folder').map(record => record.id))
  const selectedIds = new Set(selected.map(item => item.id))
  const hasUnavailable = selected.some(item => !usable.has(item.id))

  function removeSelection(id: string) {
    setSelected(previous => previous.filter(item => item.id !== id))
    clearError()
  }

  function select(record: DocumentSummary, subtitle?: string) {
    const checked = selectedIds.has(record.id)
    return <label className="document-context-option" key={record.id}>
      <Checkbox size="sm" checked={checked} disabled={pending || (selected.length >= documentSelectionLimit && !checked)}
        onCheckedChange={value => {
          if (value !== true) { removeSelection(record.id); return }
          clearError()
          setSelected(previous => previous.length >= documentSelectionLimit || previous.some(item => item.id === record.id) ? previous
            : [...previous, { id: record.id, title: record.title, revision: record.revision, location: subtitle ?? path(record) }])
        }} />
      <FileText size={15} aria-hidden="true" /><span><strong>{record.title}</strong>{subtitle && <small>{subtitle}</small>}</span>
    </label>
  }
  function branch(key: string, title: string, children: () => React.ReactNode, defaultOpen = false, isPrivate = false) {
    const open = expanded[key] ?? defaultOpen
    const Icon = key === 'library:personal' ? UserRound : Folder
    return <div className="document-context-branch" key={key}><Button type="button" variant="ghost" className="document-context-toggle" aria-expanded={open} disabled={pending}
      onClick={() => setExpanded(previous => ({ ...previous, [key]: !open }))}><ChevronDown size={14} className={open ? '' : 'document-context-closed'} aria-hidden="true" /><Icon size={15} aria-hidden="true" /><span>{title}</span>
      {isPrivate && <Lock size={12} aria-label={t('私有空间', 'Private space')} />}</Button>
      {open && <div className="product-reference-children">{children()}</div>}</div>
  }
  function renderScope(records: DocumentSummary[]) {
    if (!records.length) return <p className="team-muted document-context-empty">{t('暂无文档', 'No documents')}</p>
    const ids = new Set(records.map(record => record.id))
    const childrenByParent = new Map<string | undefined, DocumentSummary[]>()
    for (const record of records) {
      const parent = record.parentId && ids.has(record.parentId) ? record.parentId : undefined
      const siblings = childrenByParent.get(parent) ?? []
      siblings.push(record)
      childrenByParent.set(parent, siblings)
    }
    function renderTree(parentId?: string): React.ReactNode[] {
      return (childrenByParent.get(parentId) ?? []).map(record => {
        const hasChildren = childrenByParent.has(record.id)
        if (!hasChildren && record.format !== 'folder') return select(record)
        return branch(`document:${record.id}`, record.title, () => <>{record.format !== 'folder' && select(record)}
          {hasChildren ? renderTree(record.id) : <p className="team-muted document-context-empty">{t('空文件夹', 'Empty folder')}</p>}</>)
      })
    }
    const children = renderTree()
    return children.length ? children : <p className="team-muted document-context-empty" data-feedback="error">{t('文档层级不可用。', 'Document hierarchy unavailable.')}</p>
  }
  return <Modal title={t('从文档库选择附件', 'Choose documents')} onClose={() => { if (!pending) close() }} className="team-dialog-wide document-context-dialog">
    <form className="team-form" aria-busy={pending} onSubmit={event => {
      event.preventDefault()
      if (!selected.length || hasUnavailable || pending) return
      void run(async () => {
        const opened = await Promise.all(selected.map(async selection => {
          try {
            const { documentVersion } = await api.workspaceCommand({ type: 'document.version', id: selection.id, revision: selection.revision })
            if (documentVersion?.revision === selection.revision) return documentVersion
          } catch (error) {
            throw new Error(t(`无法读取「${selection.title}」的版本 ${selection.revision}。`, `Could not load version ${selection.revision} of “${selection.title}”.`) + ' ' + formatError(error))
          }
          throw new Error(t(`「${selection.title}」的所选版本已不可用。`, `The selected version of “${selection.title}” is unavailable.`))
        }))
        if (!active.current) return
        insert(opened)
        close()
      })
    }}>
      <p className="team-muted">{t('勾选时的版本会加入消息草稿。发送后，会话成员可以阅读这些内容。', 'The selected versions are added to the message draft. Chat members can read them after sending.')}</p>
      <label className="search-field"><Search size={16} aria-hidden="true" /><Input ref={searchInput} data-initial-focus type="search" aria-label={t('搜索文档或文件夹', 'Search documents or folders')} placeholder={t('搜索文档、文档集或文件夹', 'Search documents, collections or folders')} value={search} disabled={pending} onChange={event => setSearch(event.target.value)} /></label>
      <p className="team-muted document-context-count" role="status" data-feedback="info">{t(`已选择 ${selected.length} / ${documentSelectionLimit} 个文档`, `${selected.length} / ${documentSelectionLimit} documents selected`)}{pending ? t(' · 正在读取文档…', ' · Loading documents…') : ''}</p>
      {!!selected.length && <ul className="document-context-selected" aria-label={t('已选文档及版本', 'Selected documents and versions')}>
        {selected.map(item => <li key={item.id} data-unavailable={!usable.has(item.id) || undefined}>
          <Button type="button" variant="outline" size="sm" disabled={pending} title={item.location}
            aria-label={t(`移除 ${item.title}`, `Remove ${item.title}`)} onClick={() => { removeSelection(item.id); searchInput.current?.focus() }}>
            <span>{item.title}</span>{usable.has(item.id) ? <small>{t(`版本 ${item.revision}`, `Version ${item.revision}`)}</small> :
              <span data-feedback="warning">{t('不可访问', 'Unavailable')}</span>}<X size={13} aria-hidden="true" />
          </Button>
        </li>)}
      </ul>}
      <div className="team-card product-reference-tree" role="region" tabIndex={0} aria-label={t('可用文档', 'Available documents')}>
        {query ? matches.length ? matches.map(record => select(record, path(record))) : <p className="team-muted">{t('没有匹配的文档。', 'No matching documents.')}</p> : libraries.map(library => {
          const records = documents.filter(record => record.spaceId === library.id)
          const scopedCollections = collections.filter(item => item.spaceId === library.id)
          const known = new Set(scopedCollections.map(item => item.id))
          const rootRecords = records.filter(record => !record.collectionId || !known.has(record.collectionId))
          return branch(`library:${library.id ?? 'personal'}`, library.name, () => <>
            {scopedCollections.map(item => branch(`collection:${item.id}`, item.name, () => renderScope(records.filter(record => record.collectionId === item.id))))}
            {(rootRecords.length > 0 || !scopedCollections.length) && renderScope(rootRecords)}
          </>, true, library.private)
        })}
      </div>
      {hasUnavailable && <p className="team-error" role="status" data-feedback="error">{t('部分选择已不可见，请移除标记的文档后重试。', 'Some selections are no longer visible. Remove the marked documents and retry.')}</p>}
      {error && <p className="team-error" role="alert" data-feedback="error">{t('未添加附件，已保留选择。', 'Documents were not added. Your selection was retained.')} {error}</p>}
      <div className="team-actions"><Button type="button" className="secondary-button" onClick={close} disabled={pending}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" className="team-primary" disabled={!selected.length || hasUnavailable || pending}>{pending ? t('正在读取…', 'Loading…') : t(`添加${selected.length ? `（${selected.length}）` : ''}`, `Add${selected.length ? ` (${selected.length})` : ''}`)}</Button></div>
    </form>
  </Modal>
}

export function ConversationTaskPicker({ api, snapshot, chat, close, bound }: PickerProps & {
  chat: Conversation; bound: (taskId: string | null) => void
}) {
  const { t } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const [search, setSearch] = useState('')
  const [index, setIndex] = useState(0)
  const { pending, error, run } = useWorkspaceAction()
  const project = snapshot.workspace.project
  const query = search.trim().toLocaleLowerCase()
  const taskLink = taskLinkId(search, snapshot.workspace.organizationId)
  const writable = new Set(snapshot.workspace.spaces.filter(space => !space.archived && space.role && space.role !== 'guest'
    && chat.sharing.participants.every(id => space.members?.some(member => member.id === id))).map(space => space.id))
  const matches = (project?.tasks ?? []).filter(task => !task.archived && writable.has(task.spaceId)
    && (!chat.sharing.spaceId || task.spaceId === chat.sharing.spaceId)
    && (!query || task.id === taskLink || `${task.key} ${task.title}`.toLocaleLowerCase().includes(query)))
    .sort((left, right) => right.updatedAt - left.updatedAt).slice(0, 50)
  const cursor = Math.min(index, Math.max(0, matches.length - 1))
  function bind(taskId: string | null) {
    if (pending) return
    void run(async () => {
      await api.workspaceCommand({ type: 'chat.bindTask', id: chat.id, taskId })
      bound(taskId)
    })
  }

  return <Modal title={t('关联任务', 'Link task')} onClose={() => { if (!pending) close() }} className="team-dialog-wide">
    <div className="team-form">
      <label className="search-field"><Search size={16} />
        <Input data-initial-focus type="search" aria-label={t('搜索关联任务', 'Search tasks to link')} placeholder={t('搜索标题、编号或粘贴任务链接', 'Search title, ID or paste a task link')} value={search}
          onChange={event => { setSearch(event.target.value); setIndex(0) }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && matches[cursor]) { event.preventDefault(); bind(matches[cursor].id) }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setIndex(Math.min(Math.max(cursor + (event.key === 'ArrowDown' ? 1 : -1), 0), Math.max(0, matches.length - 1)))
            }
          }} />
      </label>
      <div className="search-results" aria-label={query ? t('搜索结果', 'Search results') : t('最近任务', 'Recent tasks')}>
        {matches.length > 0 && project ? matches.map((task, position) =>
          <Button key={task.id} type="button" className={position === cursor ? 'history-button selected' : 'history-button'}
            aria-current={task.id === chat.sharing.taskId ? 'true' : undefined} disabled={pending} onClick={() => bind(task.id)}>
            <ListTodo size={16} /><span>{task.key} {task.title}</span><small>{statusName(task, project, statusLocale)}</small>
          </Button>) : <p className="team-empty">{t('没有找到可关联的任务。', 'No tasks available to link.')}</p>}
      </div>
      {chat.sharing.taskId && <Button type="button" className="secondary-button" disabled={pending} onClick={() => bind(null)}>{t('取消任务关联', 'Unlink task')}</Button>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    </div>
  </Modal>
}

export function taskLinkId(value: string, organizationId: string | null) {
  const link = parseTaskDeepLink(value.trim())
  if (link) return link.organizationId === organizationId ? link.taskId : undefined
  return /^crewmesh:\/\/task\/([A-Za-z0-9_-]{1,128})\/?$/i.exec(value.trim())?.[1]
}
