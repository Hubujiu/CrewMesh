import { useUiLanguage } from './ui-language'
import { useMemo, useRef } from 'react'
import { Bot, Briefcase, Command, FileText, FolderKanban, Layers, ListTodo, MessageSquare, Search, UsersRound, X } from './ui-kit/icons'
import { createSearchMatcher, searchExcerpt } from '../../shared/document-search'
import { searchGlobalEntries } from './global-search'
import type { GlobalSearchEntry, GlobalSearchKind } from './global-search'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Command as SearchCommand, CommandInput, CommandList, CommandGroup, CommandItem } from './ui-kit/Command'
import { Select } from './ui-kit/Select'
import './global-search.css'

const labels = { tasks: '任务', conversations: '对话', epics: '专项', views: '视图', agents: 'Agent', people: '人员', spaces: '空间', documents: '文档', commands: '命令' }
const englishLabels: Record<GlobalSearchKind, string> = { tasks: 'Tasks', conversations: 'Conversations', epics: 'Epics', views: 'Views', agents: 'Agents', people: 'People', spaces: 'Spaces', documents: 'Documents', commands: 'Commands' }
const kinds = Object.keys(labels) as GlobalSearchKind[]
const icons = {tasks:ListTodo,conversations:MessageSquare,epics:FolderKanban,views:Layers,agents:Bot,people:UsersRound,spaces:Briefcase,documents:FileText,commands:Command}

export function GlobalSearchDialog({ entries, spaces, space, kind, query, onSpaceChange, onKindChange, onQueryChange, close, open, onDeepLink, onDocumentSearch }: {
  entries: readonly GlobalSearchEntry[]
  spaces: readonly { id: string; name: string }[]
  space: string
  kind: GlobalSearchKind | 'all'
  query: string
  onSpaceChange: (space: string) => void
  onKindChange: (kind: GlobalSearchKind | 'all') => void
  onQueryChange: (query: string) => void
  close: () => void
  open: (entry: GlobalSearchEntry, selectedSpace?: string) => void
  onDeepLink: (value: string) => boolean
  onDocumentSearch?: (space?: string) => void
}) {
  const { t } = useUiLanguage()
  const label = (kind: GlobalSearchKind) => t(labels[kind], englishLabels[kind])
  const inputRef = useRef<HTMLInputElement>(null)
  const spaceNames = new Map(spaces.map(item => [item.id, item.name]))
  const validSpace = spaceNames.has(space) ? space : ''
  const groups = useMemo(() => searchGlobalEntries(entries, query, validSpace, kind), [entries, query, validSpace, kind])
  const matcher = useMemo(() => createSearchMatcher(query), [query])
  function highlight(text: string, excerpt = false) {
    const range = matcher.range(text)
    if (!range) return text
    const value = excerpt && text.length > 180 ? searchExcerpt(text, range) : text
    const match = value === text ? range : matcher.range(value)
    if (!match) return value
    return <>{value.slice(0, match.start)}<mark>{value.slice(match.start, match.end)}</mark>{value.slice(match.end)}</>
  }
  return <Modal title={t('全局搜索', 'Global search')} onClose={close} className="global-search-dialog">
    <SearchCommand shouldFilter={false} label={t('全局搜索命令', 'Global search commands')} className="global-search-layout">
    <div className="global-search-controls" onKeyDown={event => {
      if (event.target !== inputRef.current && event.key !== 'Escape') event.stopPropagation()
    }}>
      <div className="global-search-input"><Search size={17} aria-hidden="true" /><CommandInput ref={inputRef} data-initial-focus maxLength={2048} aria-label={t('全局搜索内容', 'Search')} placeholder={t('搜索或执行命令…', 'Search or run a command…')} value={query} onValueChange={onQueryChange} onKeyDownCapture={event => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { if (event.key === 'Enter') event.stopPropagation(); return }
        if (event.key === 'Enter' && onDeepLink(query.trim())) { event.preventDefault(); event.stopPropagation() }
      }} />{query && <Button type="button" variant="ghost" size="sm" aria-label={t('清除搜索', 'Clear search')}
        onClick={() => { onQueryChange(''); inputRef.current?.focus() }}><X size={14} /></Button>}</div>
      <div className="global-search-filters"><Select aria-label={t('搜索空间', 'Search spaces')} value={validSpace} onChange={event => onSpaceChange(event.target.value)}><option value="">{t('全部空间', 'All spaces')}</option>{spaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
        <div role="group" aria-label={t('搜索类型', 'Search type')} className="global-search-kinds"><Button type="button" variant="ghost" size="sm" aria-pressed={kind === 'all'} onClick={() => onKindChange('all')}>{t('全部', 'All')}</Button>{kinds.map(item => <Button type="button" key={item} variant="ghost" size="sm" aria-pressed={kind === item} onClick={() => onKindChange(item)}>{label(item)}</Button>)}</div>
      </div>
    </div><CommandList className="global-search-results" aria-label={t('搜索结果', 'Search results')}>
      {groups.map(group => <CommandGroup key={group.kind} heading={`${label(group.kind)}${group.total > group.entries.length ? t(` · 显示 ${group.entries.length} / ${group.total}`, ` · Showing ${group.entries.length} / ${group.total}`) : ''}`} aria-label={t(`${labels[group.kind]}结果`, `${englishLabels[group.kind]} results`)}>{group.entries.map(entry => {
        const Icon = icons[entry.kind]
        const destination = entry.scopeIds?.includes(validSpace) ? validSpace : entry.spaceId
        const location = destination && entry.kind !== 'spaces' ? spaceNames.get(destination) : undefined
        return <CommandItem value={`${entry.kind}:${entry.id}`} key={`${entry.kind}:${entry.id}`} className="global-search-result" onSelect={() => open(entry, validSpace || undefined)}>
          <Icon size={16} aria-hidden="true" /><span className="global-search-result-text"><strong>{entry.code && <small>{highlight(entry.code)} · </small>}{highlight(entry.title)}</strong>{entry.subtitle && <small>{highlight(entry.subtitle)}</small>}{entry.detail && <small className="global-search-detail">{highlight(entry.detail, true)}</small>}</span>
          {(location || entry.badge) && <span className="global-search-meta">{entry.badge && <span>{highlight(entry.badge)}</span>}{location && <small>{location}</small>}</span>}
        </CommandItem>
      })}</CommandGroup>)}
    </CommandList>
    {!groups.length && <div className="global-search-empty"><p role="status">{t('没有找到匹配的结果。', 'No matching results.')}</p>
      {query.trim() && onDocumentSearch && <Button type="button" variant="outline" onClick={() => onDocumentSearch(validSpace || undefined)}>{t('在文档中搜索', 'Search documents')}</Button>}</div>}
    <footer className="global-search-shortcuts" aria-label={t('键盘快捷键', 'Keyboard shortcuts')}>
      <span><kbd>↑</kbd><kbd>↓</kbd>{t('选择结果', 'Select result')}</span>
      <span><kbd>Enter</kbd>{t('打开', 'Open')}</span>
      <span><kbd>Esc</kbd>{t('关闭', 'Close')}</span>
    </footer>
    </SearchCommand>
  </Modal>
}
