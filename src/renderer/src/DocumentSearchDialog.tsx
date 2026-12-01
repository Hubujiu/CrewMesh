import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Folder, Search } from './ui-kit/icons'
import type { DocumentSearchResult, DocumentSummary } from '../../shared/documents'
import { createSearchMatcher } from '../../shared/document-search'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { formatError } from './workspace-ui'
import './document-search.css'

const resultLimit = 50
const searchLength = 128
type SearchState = { query: string; context: string; result?: DocumentSearchResult; failure?: string }

function highlight(text: string, matcher: ReturnType<typeof createSearchMatcher>) {
  const ranges = matcher.ranges(text)
  if (!ranges.length) return text
  let offset = 0
  const parts = ranges.flatMap(({ start, end }) => {
    const before = text.slice(offset, start)
    offset = end
    return [before, <mark key={start}>{text.slice(start, end)}</mark>]
  })
  return [...parts, text.slice(offset)]
}

export function DocumentSearchDialog({ api, snapshot, initialQuery = '', spaceId, close, choose }: {
  api: AssistantApi
  snapshot: Snapshot
  initialQuery?: string
  spaceId?: string
  close: () => void
  choose: (document: DocumentSummary) => void
}) {
  const { t } = useUiLanguage()
  const [value, setValue] = useState(initialQuery.slice(0, searchLength))
  const [composing, setComposing] = useState(false)
  const [request, setRequest] = useState(0)
  const [remote, setRemote] = useState<SearchState>()
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLUListElement>(null)
  const query = composing ? '' : value.trim()
  const matcher = useMemo(() => createSearchMatcher(query), [query])
  const documents = (snapshot.workspace.documents ?? []).filter(document => spaceId === undefined || document.spaceId === spaceId)
  const context = JSON.stringify([snapshot.account.server, snapshot.account.current?.id, snapshot.workspace.organizationId, spaceId,
    documents.map(document => [document.id, document.revision])])
  const supportsContent = snapshot.workspace.supportsDocumentContentSearch === true
  const current = remote?.query === query && remote.context === context ? remote : undefined
  const loading = !!query && supportsContent && !current

  useEffect(() => {
    setRemote(undefined)
    if (!query || !supportsContent) return
    let active = true
    const timer = window.setTimeout(() => {
      void api.workspaceCommand({ type: 'document.search', query, spaceId }).then(response => {
        if (!active) return
        if (!response.documentSearch) throw new Error('文档正文搜索暂不可用。')
        setRemote({ query, context, result: response.documentSearch })
      }).catch(error => {
        if (active) setRemote({ query, context, failure: formatError(error) })
      })
    }, 220)
    return () => { active = false; window.clearTimeout(timer) }
  }, [api, context, query, request, spaceId, supportsContent])

  const byId = new Map(documents.map(document => [document.id, document]))
  const hits = new Map<string, { document: DocumentSummary; excerpt?: string }>()
  if (query) {
    for (const document of documents) if (matcher.matches(document.title)) hits.set(document.id, { document })
  }
  // A snapshot may have dropped a document since the read-only search began.
  if (supportsContent) for (const match of current?.result?.items ?? []) {
    const document = byId.get(match.id)
    if (document) hits.set(document.id, { document, excerpt: match.excerpt })
  }
  const visible = [...hits.values()].slice(0, resultLimit)
  const libraries = new Map(snapshot.workspace.spaces.map(space => [space.id, space.name]))
  const collections = new Map(snapshot.workspace.documentCollections?.map(collection => [collection.id, collection.name]))

  function path(document: DocumentSummary) {
    const parents = []
    const seen = new Set([document.id])
    let parentId = document.parentId
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId)
      const parent = byId.get(parentId)
      if (!parent) break
      parents.unshift(parent.title)
      parentId = parent.parentId
    }
    const library = document.spaceId ? libraries.get(document.spaceId) ?? t('团队文档', 'Team documents') : t('我的文档', 'My documents')
    const collection = document.collectionId ? collections.get(document.collectionId) : undefined
    return [library, collection, ...parents].filter(Boolean).join(' / ')
  }

  return <Modal title={t('搜索文档', 'Search documents')} onClose={close} className="document-search-dialog">
    <div className="document-search-query">
      <Search size={16} aria-hidden="true" />
      <Input ref={input} data-initial-focus type="search" aria-label={t('搜索所有文档', 'Search all documents')} placeholder={supportsContent ? t('搜索文档标题或正文', 'Search document titles or content') : t('搜索文档标题', 'Search document titles')}
        value={value} maxLength={searchLength} onChange={event => setValue(event.target.value)}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || composing || !visible.length) return
          if (event.key === 'Enter') { event.preventDefault(); choose(visible[0].document) }
          if (event.key === 'ArrowDown') { event.preventDefault(); results.current?.querySelector('button')?.focus() }
        }} />
    </div>
    <p className="document-search-scope">{spaceId ? libraries.get(spaceId) ?? t('所选空间', 'Selected space')
      : t('我的文档和有权限访问的空间', 'My documents and accessible spaces')}</p>
    <ul ref={results} className="document-search-results" aria-label={t('文档搜索结果', 'Document search results')} onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const row = (event.target as Element).closest('li')
      if (!row) return
      const next = event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling
      event.preventDefault()
      if (next) next.querySelector('button')?.focus()
      else if (event.key === 'ArrowUp') input.current?.focus()
    }}>
      {visible.map(({ document, excerpt }) => {
        const Icon = document.format === 'folder' ? Folder : FileText
        const location = path(document)
        return <li key={document.id}>
          <Button type="button" variant="ghost" size="content" autoHeight className="document-search-result" onClick={() => choose(document)}>
            <Icon size={16} aria-hidden="true" />
            <span className="document-search-result-copy">
              <strong>{highlight(document.title, matcher)}</strong>
              <small title={location}>{location}</small>
              {excerpt && <span>{highlight(excerpt, matcher)}</span>}
            </span>
          </Button>
        </li>
      })}
    </ul>
    <div className="document-search-feedback">
      <p className={current?.failure ? 'team-error' : 'document-search-status'} role={current?.failure ? 'alert' : 'status'} data-feedback={current?.failure ? 'error' : 'info'}>
        {current?.failure && supportsContent ? t('正文搜索失败。', 'Content search failed.') + current.failure
          : !query ? t('输入关键词开始搜索。', 'Enter a search term.')
          : loading ? <LoadingSkeleton variant="inline" label={t('正在搜索正文…', 'Searching content…')} />
          : !visible.length ? t('没有匹配的文档。', 'No matching documents.')
          : hits.size > resultLimit || current?.result?.truncated ? t('结果有上限，可以增加关键词缩小范围。', 'Results are limited. Add search terms to narrow them.') : ''}
      </p>
      <Button type="button" variant="outline" size="sm" data-layout-hidden={!supportsContent || !current?.failure || undefined} disabled={!supportsContent || !current?.failure}
        onClick={() => setRequest(value => value + 1)}>{t('重试', 'Retry')}</Button>
    </div>
  </Modal>
}
