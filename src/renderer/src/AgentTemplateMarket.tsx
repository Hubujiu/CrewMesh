import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { grokListingUrl } from '../../shared/grok-market'
import type { GrokAvatar, GrokCatalog, GrokListing, GrokTemplatePreview, GrokUpdateMode } from '../../shared/grok-market'
import avatarShapes from './grok-bot-avatar-shapes.json'
import { CreateAgentDialog } from './Agents'
import { MarketDirectoryCard, MarketDirectoryToolbar } from './MarketDirectory'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { Select } from './ui-kit/Select'
import { ArrowUpRight } from './ui-kit/icons'
import { formatError } from './workspace-ui'
import './agent-template-market.css'

// Public marketplace avatar colors and silhouettes, keyed by the catalog's defaultAvatar fields.
const avatarColors = {
  black: ['#000000', '#FFFFFF'],
  blue: ['#2A92FE', '#0E74E0'],
  brown: ['#A27952', '#855C36'],
  cyan: ['#1CC3B0', '#00A592'],
  gray: ['#959595', '#777777'],
  green: ['#00C972', '#009957'],
  magenta: ['#FF5EB1', '#E02A88'],
  orange: ['#FF781C', '#FF6700'],
  red: ['#FF3E51', '#E02135'],
  violet: ['#A97EFE', '#804EE0'],
  yellow: ['#FFAF38', '#FF9800'],
}

function GrokBotAvatar({ avatar }: { avatar?: GrokAvatar }) {
  if (!avatar || !Object.hasOwn(avatarShapes, avatar.shape) || !Object.hasOwn(avatarColors, avatar.color)) return null
  const paths = avatarShapes[avatar.shape as keyof typeof avatarShapes]
  const [light, dark] = avatarColors[avatar.color as keyof typeof avatarColors]
  const style = { '--grok-avatar-light': light, '--grok-avatar-dark': dark } as CSSProperties
  return <svg className="grok-bot-avatar" viewBox="-2 -2 104 104" style={style} aria-hidden="true">
    <path d={paths.join(' ')} fillRule="evenodd" />
  </svg>
}

function TemplateDisclosure({ title, children }: { title: string; children: ReactNode }) {
  return <Accordion type="single" collapsible className="grok-template-disclosure"><AccordionItem value="content">
    <AccordionTrigger>{title}</AccordionTrigger><AccordionContent>{children}</AccordionContent>
  </AccordionItem></Accordion>
}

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
      completed={(name, createdSpaceId, id, updated) => {
        setSlug(undefined)
        setNotice(updated ? `「${name}」已更新到最新模板。` : `「${name}」已导入。`)
        if (!updated) openAgent?.(createdSpaceId, id)
      }} />}
  </section>
}

function GrokTemplateDialog({ api, snapshot, spaceId, slug, close, completed }: {
  api: AssistantApi; snapshot: Snapshot; spaceId?: string | null; slug: string; close: () => void
  completed: (name: string, spaceId: string, id: string, updated?: boolean) => void
}) {
  const [preview, setPreview] = useState<GrokTemplatePreview>()
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [creating, setCreating] = useState(false)
  const [pending, setPending] = useState(false)
  const canCreate = snapshot.workspace.spaces.some(space => space.role && space.role !== 'guest' && !space.archived)
  const agents = snapshot.agents.filter(agent => agent.grokTemplate?.slug === slug && agent.authorization.permission === 'manage' && !agent.authorization.archived)
  const installedVersions = agents.map(agent => agent.grokTemplate?.version).join(',')

  useEffect(() => {
    let active = true
    void api.previewGrokTemplate(slug).then(value => { if (active) { setPreview(value); setLoadError('') } }, failure => { if (active) setLoadError(formatError(failure)) })
    return () => { active = false }
  }, [api, slug, attempt, installedVersions])

  async function update(agent: typeof agents[number]) {
    if (pending || !preview || !agent.grokTemplate) return
    setError(''); setPending(true)
    try {
      const applied = await api.updateGrokTemplate(agent.id, preview.template.id, agent.grokTemplate.version)
      completed(applied.name, agent.authorization.spaceId, applied.id, true)
    } catch (failure) { setError(formatError(failure)) }
    finally { setPending(false) }
  }

  async function changeUpdateMode(agentId: string, mode: GrokUpdateMode) {
    if (pending) return
    setError(''); setPending(true)
    try { await api.setGrokTemplateUpdateMode(agentId, mode) }
    catch (failure) { setError(formatError(failure)) }
    finally { setPending(false) }
  }

  const installedAgents = !!agents.length && <section><h3>已导入的 Agent</h3><ul className="agent-template-skills">
        {agents.map(agent => <li key={agent.id}><div className="grok-template-update"><strong>{agent.name}</strong>
          <label className="grok-update-mode">模板更新方式<Select value={agent.grokTemplate?.updateMode ?? 'manual'} disabled={pending}
            onChange={event => { void changeUpdateMode(agent.id, event.target.value === 'automatic' ? 'automatic' : 'manual') }}>
            <option value="manual">手动更新</option><option value="automatic">自动更新</option>
          </Select></label>
          {agent.grokTemplate?.updateMode === 'automatic' && <small>运行 CrewMesh 时自动检查并应用指令和技能更新。</small>}
          {agent.grokTemplateUpdateError && <p className="team-error" role="status">自动更新待处理。{agent.grokTemplateUpdateError}</p>}
          <TemplateDisclosure title="查看当前指令与技能"><p className="agent-template-instructions">{agent.instructions}</p><p>{agent.skills.map(skill => skill.name).join('、')}</p></TemplateDisclosure>
          <Button type="button" variant="outline" disabled={pending || !preview || agent.grokTemplate?.version === preview.version}
            onClick={() => { void update(agent) }}>
            {preview && agent.grokTemplate?.version === preview.version ? '已是最新版本' : '应用下方新版指令和技能'}
          </Button>
        </div></li>)}
      </ul></section>
  const closeWhenIdle = () => { if (!pending) close() }
  if (!preview) return <Modal title="Grok Bot 模板" onClose={closeWhenIdle}>
    {installedAgents}
    {error && <p className="team-error" role="alert">{error}</p>}
    {loadError ? <><p className="team-error" role="alert">{loadError}</p><Button type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>重试</Button></> : <LoadingSkeleton label="正在读取模板…" />}
  </Modal>
  if (creating) return <CreateAgentDialog api={api} snapshot={snapshot} grok={preview} selectedSpace={spaceId ?? null}
    close={() => setCreating(false)} created={(agent, createdSpaceId) => completed(agent.name, createdSpaceId, agent.id)} />

  const { listing, template, skills, routines, plugins, omittedSkills } = preview
  return <Modal title={template.name} onClose={closeWhenIdle} className="agent-template-dialog">
    <div className="agent-template-dialog-layout"><div className="agent-template-dialog-body">
      <div className="agent-template-detail-heading"><GrokBotAvatar avatar={listing.avatar} /><div><strong>{listing.creator}</strong><p>{listing.description}</p></div></div>
      {installedAgents}
      <section><h3>Agent 指令</h3><p className="agent-template-instructions">{template.instructions || '该模板未附带人设指令。'}</p></section>
      <section><h3>技能 · {skills.length}</h3>{skills.length ? <ul className="agent-template-skills">{skills.map((skill, index) => <li key={index}>
        <TemplateDisclosure title={skill.name}><p>{skill.description}</p><p className="agent-template-instructions">{skill.body}</p></TemplateDisclosure>
      </li>)}</ul> : <p>该模板没有可导入的技能。</p>}</section>
      {!!omittedSkills.length && <p className="ecosystem-note">以下技能超出 CrewMesh 限制或正文无效：{omittedSkills.join('、')}</p>}
      {!!routines.length && <section><h3>定时或触发任务 · 供配置时参考</h3><ul className="agent-template-skills">{routines.map((routine, index) => <li key={index}>
        <TemplateDisclosure title={routine.name}><p className="agent-template-instructions">{routine.content}</p></TemplateDisclosure>
      </li>)}</ul></section>}
      {!!plugins.length && <section><h3>插件依赖</h3><p>{plugins.join('、')}</p></section>}
      {error && <p className="team-error" role="alert">{error}</p>}
      {!canCreate && <p className="team-muted">当前组织没有你可创建 Agent 的空间。</p>}
    </div><footer className="agent-dialog-actions agent-template-footer">
      <Button type="button" variant="ghost" disabled={pending} onClick={() => { void api.openLink(grokListingUrl(slug)).catch(error => setError(formatError(error))) }}>查看原模板 <ArrowUpRight size={14} /></Button>
      <Button type="button" variant="outline" disabled={pending} onClick={close}>关闭</Button>
      <Button type="button" variant="primary" disabled={!canCreate || pending} onClick={() => setCreating(true)}>导入为 Agent</Button>
    </footer></div>
  </Modal>
}
