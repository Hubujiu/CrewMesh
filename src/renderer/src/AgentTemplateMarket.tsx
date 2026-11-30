import { useEffect, useState } from 'react'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import type { GrokCatalog, GrokListing, GrokTemplatePreview } from '../../shared/grok-market'
import { AgentTemplateDialog, GrokBotAvatar } from './AgentTemplateDialog'
import { CreateAgentDialog } from './Agents'
import { MarketDirectoryCard, MarketDirectoryToolbar } from './MarketDirectory'
import { Button } from './ui-kit/Button'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { Select } from './ui-kit/Select'
import { formatError } from './workspace-ui'

export function GrokTemplateMarket({ api, snapshot, spaceId, openAgent }: {
  api: AssistantApi; snapshot: Snapshot; spaceId?: string | null; openAgent?: (spaceId: string, agentId: string) => void
}) {
  const [catalog, setCatalog] = useState<GrokCatalog>()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState('recommended')
  const [catalogError, setCatalogError] = useState('')
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [slug, setSlug] = useState<string>()

  useEffect(() => {
    let active = true
    async function refresh() {
      setLoading(true)
      setCatalogError('')
      try {
        const result = await api.listGrokMarket()
        if (active) setCatalog(result)
      } catch (error) {
        if (active) setCatalogError(formatError(error))
      } finally {
        if (active) setLoading(false)
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 5 * 60_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [api])

  const imported = snapshot.agents.filter(agent => agent.grokTemplate && agent.authorization.permission === 'manage' && !agent.authorization.archived)
  const selectedCategory = catalog?.categories.includes(category) ? category : ''
  const entries = catalog?.listings.filter(item => (!selectedCategory || item.categories.includes(selectedCategory)) &&
    [item.name, item.creator, item.description, ...item.categories].some(value => value.toLocaleLowerCase().includes(query))) ?? []
  if (sort === 'updated') entries.sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt))
  if (sort === 'name') entries.sort((a, b) => a.name.localeCompare(b.name))

  function updated(item: GrokListing) {
    return !!item.updatedAt && imported.some(agent => agent.grokTemplate?.slug === item.slug && agent.grokTemplate.updatedAt !== item.updatedAt)
  }

  return <section className="market-directory" aria-label="Grok Bot 模板目录">
    <MarketDirectoryToolbar search={search} searchLabel="搜索 Grok Bot 模板" placeholder="搜索 Grok Bot 模板" onSearchChange={setSearch}
      onSearch={() => setQuery(search.trim().toLocaleLowerCase())}>
      <label><Select value={selectedCategory} aria-label="Grok Bot 模板分类" disabled={!catalog} onChange={event => setCategory(event.target.value)}>
        <option value="">全部分类</option>
        {catalog?.categories.map(item => <option key={item} value={item}>{item}</option>)}
      </Select></label>
      <label><Select value={sort} aria-label="Grok Bot 模板排序" disabled={!catalog} onChange={event => setSort(event.target.value)}>
        <option value="recommended">综合推荐</option>
        <option value="updated">最近更新</option>
        <option value="name">按名称</option>
      </Select></label>
    </MarketDirectoryToolbar>
    {notice && <p role="status" className="ecosystem-note">{notice}</p>}
    {catalogError && <p role="alert" className="team-error">{catalogError}</p>}
    <div className="market-directory-grid" aria-label="Grok Bot 模板搜索结果" aria-busy={loading}>
      {!catalog && loading && <LoadingSkeleton label="正在加载 Grok Bot 市场…" />}
      {entries.map(item => <MarketDirectoryCard key={item.slug} name={item.name} subtitle={item.creator} description={item.description}
        icon={<GrokBotAvatar avatar={item.avatar} />} ariaLabel={`查看模板 ${item.name}`} onOpen={() => { setNotice(''); setSlug(item.slug) }}>
        {item.categories.map(group => <span className="ecosystem-tag" key={group}>{group}</span>)}
        {updated(item) && <span className="ecosystem-tag">有更新</span>}
      </MarketDirectoryCard>)}
      {catalog && !entries.length && <p className="market-directory-empty">没有找到匹配的 Grok Bot 模板。</p>}
    </div>
    {slug && <GrokTemplateDialog key={slug} api={api} snapshot={snapshot} spaceId={spaceId} slug={slug} close={() => setSlug(undefined)}
      completed={(name, createdSpaceId, id) => {
        setSlug(undefined)
        setNotice(`「${name}」已导入。`)
        openAgent?.(createdSpaceId, id)
      }} />}
  </section>
}

function GrokTemplateDialog({ api, snapshot, spaceId, slug, close, completed }: {
  api: AssistantApi; snapshot: Snapshot; spaceId?: string | null; slug: string; close: () => void
  completed: (name: string, spaceId: string, id: string) => void
}) {
  const [preview, setPreview] = useState<GrokTemplatePreview>()
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [creating, setCreating] = useState(false)
  const canCreate = snapshot.workspace.spaces.some(space => space.role && space.role !== 'guest' && !space.archived)

  useEffect(() => {
    let active = true
    void api.previewGrokTemplate(slug).then(value => { if (active) setPreview(value) }, failure => { if (active) setLoadError(formatError(failure)) })
    return () => { active = false }
  }, [api, slug, attempt])

  if (!preview) return <AgentTemplateDialog title="Grok Bot 模板" onClose={close}>
    {loadError ? <><p className="team-error" role="alert">{loadError}</p><Button type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>重试</Button></> : <LoadingSkeleton label="正在读取模板…" />}
  </AgentTemplateDialog>
  if (creating) return <CreateAgentDialog api={api} snapshot={snapshot} grok={preview} selectedSpace={spaceId ?? null}
    close={() => setCreating(false)} created={(agent, createdSpaceId) => completed(agent.name, createdSpaceId, agent.id)} />

  return <AgentTemplateDialog title={preview.listing.name} preview={preview} onClose={close}
    footer={<Button type="button" variant="mono" disabled={!canCreate} onClick={() => setCreating(true)}>使用该模板创建 Agent</Button>}>
    <section>
      <h3>Agent 指令</h3>
      <p className="agent-template-instructions">{preview.template.instructions || '该模板未附带人设指令。'}</p>
    </section>
    {!!preview.omittedSkills.length && <p className="ecosystem-note">以下技能无法导入：{preview.omittedSkills.join('、')}</p>}
    {!canCreate && <p className="team-muted">当前组织没有你可创建 Agent 的空间。</p>}
  </AgentTemplateDialog>
}
