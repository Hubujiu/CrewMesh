import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, Download, RefreshCw, Search, Star } from './ui-kit/icons'
import type { SkillHubCategory, SkillHubEntry, SkillHubPage, SkillHubQuery, SkillHubSort } from '../../shared/ecosystem'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { MarketIdentity, categoryVisual } from './MarketIdentity'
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
  const page = current?.page
  const pages = page ? Math.max(1, Math.ceil(page.total / Math.max(1, page.pageSize))) : 1
  const categoryName = (id: string) => categories?.find(item => item.id === id)?.name
  const showRecommendations = !query.search && !query.category && query.page === 1 && query.sort === 'score'
  const recommendations = page && showRecommendations
    ? [...new Set(page.entries.map(entry => entry.category).filter(Boolean))].slice(0, 4).map(id => ({ id, entries: page.entries.filter(entry => entry.category === id).slice(0, 3) })) : []
  function update(patch: Partial<SkillHubQuery>) { setQuery(previous => ({ ...previous, ...patch, page: patch.page ?? 1 })) }
  return <section className="skillhub-market" aria-label="SkillHub 技能目录">
    <form className="skillhub-market-controls" onSubmit={event => { event.preventDefault(); update({ search: search.trim() }) }}>
      <div className="skillhub-query"><label className="ecosystem-search skillhub-search"><Search size={15} aria-hidden="true" /><Input type="search" aria-label="搜索 SkillHub 技能" maxLength={200} placeholder="搜索技能" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <Button type="submit" variant="outline" size="sm">搜索</Button></div>
      <label><Select aria-label="SkillHub 分类" value={query.category} onChange={event => update({ category: event.target.value })}>
        <option value="">全部分类</option>{categories?.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
      </Select></label>
      <label><Select aria-label="SkillHub 排序" value={query.sort} onChange={event => update({ sort: event.target.value as SkillHubSort })}>
        {sorts.map(sort => <option key={sort.value} value={sort.value}>{sort.label}</option>)}
      </Select></label>
    </form>
    {showRecommendations && <section className="skillhub-recommendations" aria-label="按分类探索 SkillHub">
      <div className="skillhub-recommendation-grid">
        {!current && [0, 1, 2, 3].map(index => <div className="skillhub-recommendation skillhub-placeholder" key={index}>
          <LoadingSkeleton label="正在读取推荐…" />
        </div>)}
        {recommendations.map(group => {
          const name = categoryName(group.id) ?? group.id
          return <section key={group.id} className="skillhub-recommendation" data-tone={categoryVisual(group.id)[1]}>
            <Button type="button" variant="ghost" className="skillhub-group-heading" aria-label={`查看分类：${name}`} onClick={() => update({ category: group.id })}>
              <strong>{name}</strong><ChevronRight size={14} />
            </Button>
            {group.entries.map(entry => <Button type="button" variant="ghost" className="skillhub-group-item" key={entryKey(entry)} onClick={() => onOpen(entry, name)}>
              <MarketIdentity entry={entry} category={group.id} small /><span>{entry.name}</span>
            </Button>)}
          </section>
        })}
      </div>
    </section>}
    <div className="skillhub-feedback">
      <p className="skillhub-note" role={current?.error ? 'alert' : 'status'}>
        {current?.error ? `无法读取 SkillHub 目录：${current.error}` : !current ? '正在读取 SkillHub 目录…'
          : page ? `SkillHub 共 ${number(page.total)} 项 · 第 ${number(page.page)} / ${number(pages)} 页` : ''}
        {categoryError && ' · 分类暂不可用。'}
      </p>
      <Button type="button" variant="outline" size="sm" disabled={!current?.error && !categoryError}
        data-layout-hidden={!current?.error && !categoryError || undefined} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} />重试</Button>
    </div>
    <div className="skillhub-results" aria-label="SkillHub 搜索结果" aria-busy={!current}>
      {!current && <LoadingSkeleton label="正在读取 SkillHub 目录…" />}
      {page?.entries.map(entry => <Button type="button" variant="outline" className="skillhub-card" key={entryKey(entry)} onClick={() => onOpen(entry, categoryName(entry.category))}>
        <span className="skillhub-card-title"><MarketIdentity entry={entry} category={entry.category} />
          <span><strong title={entry.name}>{entry.name}</strong><small title={entry.publisher ?? entry.slug}>{entry.publisher ?? entry.slug} · v{entry.version}</small></span>
        </span>
        <span className="skillhub-description">{entry.description || '暂无描述'}</span>
        <span className="skillhub-meta">
          {entry.category && <span className="ecosystem-tag">{categoryName(entry.category) ?? entry.category}</span>}
          {entry.downloads !== undefined && <span title={`下载 ${number(entry.downloads)}`} aria-label={`下载 ${number(entry.downloads)}`}><Download size={12} />{compactNumber(entry.downloads)}</span>}
          {entry.stars !== undefined && <span title={`收藏 ${number(entry.stars)}`} aria-label={`收藏 ${number(entry.stars)}`}><Star size={12} />{compactNumber(entry.stars)}</span>}
        </span>
      </Button>)}
      {page && !page.entries.length && <div className="skillhub-message">没有符合条件的技能。</div>}
    </div>
    <nav className="skillhub-pagination" aria-label="SkillHub 分页">
      <Button type="button" variant="outline" disabled={!page || page.page <= 1} onClick={() => { if (page) update({ page: page.page - 1 }) }}><ArrowLeft size={14} />上一页</Button>
      <span>第 {number(page?.page ?? query.page)} / {page ? number(pages) : '—'} 页</span>
      <Button type="button" variant="outline" disabled={!page || page.page >= pages} onClick={() => { if (page) update({ page: page.page + 1 }) }}>下一页<ArrowRight size={14} /></Button>
    </nav>
  </section>
}
