import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Download, RefreshCw, Star } from './ui-kit/icons'
import type { SkillHubCategory, SkillHubEntry, SkillHubPage, SkillHubQuery, SkillHubSort } from '../../shared/ecosystem'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { MarketIdentity } from './MarketIdentity'
import { MarketDirectoryCard, MarketDirectoryToolbar } from './MarketDirectory'
import './skillhub-market.css'

const sorts: { value: SkillHubSort; label: string }[] = [
  { value: 'score', label: '综合推荐' }, { value: 'downloads', label: '下载量' }, { value: 'stars', label: '收藏数' },
  { value: 'installs', label: '安装量' }, { value: 'updated_at', label: '最近更新' },
]
const initialQuery: SkillHubQuery = { search: '', category: '', sort: 'score', page: 1 }
const number = new Intl.NumberFormat('zh-CN').format
const compactNumber = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format
const entryKey = (entry: SkillHubEntry) => JSON.stringify([entry.slug, entry.version, entry.publisherHandle])

export function SkillHubMarket({ api, onOpen, refreshKey }: { api: AssistantApi; onOpen: (entry: SkillHubEntry, categoryLabel?: string) => void; refreshKey?: string | number }) {
  const [query, setQuery] = useState<SkillHubQuery>(initialQuery)
  const [search, setSearch] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [categories, setCategories] = useState<SkillHubCategory[]>()
  const [categoryError, setCategoryError] = useState(false)
  const [result, setResult] = useState<{ key: string; page?: SkillHubPage; error?: string }>()
  const key = JSON.stringify([query, refresh, refreshKey])
  useEffect(() => {
    let active = true
    setCategoryError(false)
    void api.skillHubCategories().then(value => { if (active) setCategories(value) }, () => { if (active) { setCategories(undefined); setCategoryError(true) } })
    return () => { active = false }
  }, [api, refresh, refreshKey])
  useEffect(() => {
    let active = true
    void api.listSkillHub(query).then(page => { if (active) setResult({ key, page }) }, error => {
      if (active) setResult({ key, error: formatError(error) })
    })
    return () => { active = false }
  }, [api, key])
  const current = result?.key === key ? result : undefined
  const directoryError = current?.error
  const hasError = !!directoryError || categoryError
  const page = current?.page
  const pages = page ? Math.max(1, Math.ceil(page.total / Math.max(1, page.pageSize))) : 1
  const categoryName = (id: string) => categories?.find(item => item.id === id)?.name
  function update(patch: Partial<SkillHubQuery>) { setQuery(previous => ({ ...previous, ...patch, page: patch.page ?? 1 })) }
  return <section className="market-directory" aria-label="SkillHub 技能目录">
    <MarketDirectoryToolbar search={search} searchLabel="搜索 SkillHub 技能" placeholder="搜索技能" onSearchChange={setSearch}
      onSearch={() => update({ search: search.trim() })}>
      <label><Select aria-label="SkillHub 分类" value={query.category} onChange={event => update({ category: event.target.value })}>
        <option value="">全部分类</option>{categories?.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
      </Select></label>
      <label><Select aria-label="SkillHub 排序" value={query.sort} onChange={event => update({ sort: event.target.value as SkillHubSort })}>
        {sorts.map(sort => <option key={sort.value} value={sort.value}>{sort.label}</option>)}
      </Select></label>
    </MarketDirectoryToolbar>
    <div className="skillhub-feedback" hidden={!hasError}>
      <p className="skillhub-note" role={directoryError ? 'alert' : 'status'} data-feedback={directoryError ? 'error' : 'info'}>
        {directoryError && `无法读取 SkillHub 目录：${directoryError}`}
        {categoryError && (directoryError ? ' · 分类暂不可用。' : '分类暂不可用。')}
      </p>
      <Button type="button" variant="outline" size="sm" disabled={!hasError} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} />重试</Button>
    </div>
    <div className="market-directory-grid" aria-label="SkillHub 搜索结果" aria-busy={!current}>
      {!current && <LoadingSkeleton label="正在读取 SkillHub 目录…" />}
      {page?.entries.map(entry => <MarketDirectoryCard key={entryKey(entry)} name={entry.name} subtitle={`${entry.publisher ?? entry.slug} · v${entry.version}`}
        description={entry.description} icon={<MarketIdentity entry={entry} category={entry.category} />}
        onOpen={() => onOpen(entry, categoryName(entry.category))}>
        {entry.category && <span className="ecosystem-tag">{categoryName(entry.category) ?? entry.category}</span>}
        {entry.downloads !== undefined && <span className="market-card-stat" title={`下载 ${number(entry.downloads)}`} aria-label={`下载 ${number(entry.downloads)}`}><Download size={12} />{compactNumber(entry.downloads)}</span>}
        {entry.stars !== undefined && <span className="market-card-stat" title={`收藏 ${number(entry.stars)}`} aria-label={`收藏 ${number(entry.stars)}`}><Star size={12} />{compactNumber(entry.stars)}</span>}
      </MarketDirectoryCard>)}
      {page && !page.entries.length && <p className="market-directory-empty">没有符合条件的技能。</p>}
    </div>
    <nav className="skillhub-pagination" aria-label="SkillHub 分页">
      <Button type="button" variant="outline" disabled={!page || page.page <= 1} onClick={() => { if (page) update({ page: page.page - 1 }) }}><ArrowLeft size={14} />上一页</Button>
      <span>第 {number(page?.page ?? query.page)} / {page ? number(pages) : '—'} 页</span>
      <Button type="button" variant="outline" disabled={!page || page.page >= pages} onClick={() => { if (page) update({ page: page.page + 1 }) }}>下一页<ArrowRight size={14} /></Button>
    </nav>
  </section>
}
