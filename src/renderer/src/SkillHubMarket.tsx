import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, RefreshCw, Search } from './ui-kit/icons'
import type { SkillHubCategory, SkillHubEntry, SkillHubPage, SkillHubQuery, SkillHubSort } from '../../shared/ecosystem'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import './skillhub-market.css'

const sorts: { value: SkillHubSort; label: string }[] = [
  { value: 'score', label: '综合推荐' }, { value: 'downloads', label: '下载量' }, { value: 'stars', label: '收藏数' },
  { value: 'installs', label: '安装量' }, { value: 'updated_at', label: '最近更新' },
]
const initialQuery: SkillHubQuery = { search: '', category: '', sort: 'score', page: 1 }
const number = (value: number) => new Intl.NumberFormat('zh-CN').format(value)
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
    <div className="skillhub-market-intro"><div><h2>SkillHub 技能</h2><p>浏览 SkillHub 公共目录。打开详情时会下载技能包供预览。</p></div></div>
    <form className="skillhub-market-controls" onSubmit={event => { event.preventDefault(); update({ search: search.trim() }) }}>
      <label className="skillhub-search"><Search size={15} aria-hidden="true" /><Input type="search" aria-label="搜索 SkillHub 技能" maxLength={200} placeholder="搜索技能" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <Button type="submit" variant="outline">搜索</Button>
      <label>分类<Select aria-label="SkillHub 分类" value={query.category} onChange={event => update({ category: event.target.value })}>
        <option value="">全部分类</option>{categories?.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
      </Select></label>
      <label>排序<Select aria-label="SkillHub 排序" value={query.sort} onChange={event => update({ sort: event.target.value as SkillHubSort })}>
        {sorts.map(sort => <option key={sort.value} value={sort.value}>{sort.label}</option>)}
      </Select></label>
    </form>
    <div className="skillhub-feedback">
      <p className="skillhub-note" role={current?.error ? 'alert' : 'status'}>
        {current?.error ? `无法读取 SkillHub 目录：${current.error}` : !current ? '正在读取 SkillHub 目录…'
          : page ? `SkillHub 共 ${number(page.total)} 项 · 第 ${number(page.page)} / ${number(pages)} 页` : ''}
        {categoryError && ' · 分类暂不可用。'}
      </p>
      <Button type="button" variant="outline" size="sm" disabled={!current?.error && !categoryError}
        data-layout-hidden={!current?.error && !categoryError || undefined} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} />重试</Button>
    </div>
    {showRecommendations && <section className="skillhub-recommendations" aria-label="按分类探索 SkillHub">
      <h3>按分类探索</h3>
      <div className="skillhub-recommendation-grid">
        {recommendations.map(group => {
          const name = categoryName(group.id) ?? group.id
          return <section key={group.id} className="skillhub-recommendation">
            <div><strong title={name}>{name}</strong><Button type="button" variant="ghost" size="sm" onClick={() => update({ category: group.id })}>查看分类</Button></div>
            {group.entries.map(entry => <Button type="button" variant="ghost" key={entryKey(entry)} onClick={() => onOpen(entry, categoryName(entry.category))}>{entry.name}</Button>)}
          </section>
        })}
        {!recommendations.length && <p className="skillhub-note">{!current ? <LoadingSkeleton label="正在读取推荐…" /> : '暂无分类推荐。'}</p>}
      </div>
    </section>}
    <div className="skillhub-results" aria-label="SkillHub 搜索结果" aria-busy={!current}>
      {!current && <LoadingSkeleton label="正在读取 SkillHub 目录…" />}
      {page?.entries.map(entry => <Button type="button" variant="outline" className="skillhub-card" key={entryKey(entry)} onClick={() => onOpen(entry, categoryName(entry.category))}>
        <span className="skillhub-card-title"><BookOpen size={17} aria-hidden="true" /><strong>{entry.name}</strong>{categoryName(entry.category) && <span className="skillhub-category">{categoryName(entry.category)}</span>}</span>
        <span className="skillhub-description">{entry.description || '暂无描述'}</span>
        <span className="skillhub-meta">{entry.publisher && <span>发布者：{entry.publisher}</span>}<span>版本 {entry.version}</span>{entry.downloads !== undefined && <span>下载 {number(entry.downloads)}</span>}{entry.stars !== undefined && <span>收藏 {number(entry.stars)}</span>}{entry.installs !== undefined && <span>安装 {number(entry.installs)}</span>}</span>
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
