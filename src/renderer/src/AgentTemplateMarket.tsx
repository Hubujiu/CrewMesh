import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { grokListingSlug, grokListingUrl } from '../../shared/grok-market'
import type { GrokCatalog, GrokListing, GrokTemplatePreview, GrokUpdateMode } from '../../shared/grok-market'
import { MarketIdentity } from './MarketIdentity'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { CreateAgentDialog } from './Agents'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Input } from './ui-kit/Input'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { Select } from './ui-kit/Select'
import { ArrowUpRight, Link2, RefreshCw } from './ui-kit/icons'
import { formatError } from './workspace-ui'
import './agent-template-market.css'

const marketUrl = 'https://x.ai/bot/marketplace'

function TemplateDisclosure({ title, children }: { title: string; children: ReactNode }) {
  return <Accordion type="single" collapsible className="grok-template-disclosure"><AccordionItem value="content">
    <AccordionTrigger>{title}</AccordionTrigger><AccordionContent>{children}</AccordionContent>
  </AccordionItem></Accordion>
}

export function GrokTemplateMarket({ api, snapshot, spaceId, search, openAgent }: {
  api: AssistantApi; snapshot: Snapshot; spaceId?: string | null; search: string; openAgent?: (spaceId: string, agentId: string) => void
}) {
  const [catalog, setCatalog] = useState<GrokCatalog>()
  const [category, setCategory] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [link, setLink] = useState('')
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkError, setLinkError] = useState('')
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
  }, [api, reload])

  const imported = snapshot.agents.filter(agent => agent.grokTemplate && agent.authorization.permission === 'manage' && !agent.authorization.archived)
  const query = search.trim().toLocaleLowerCase()
  const selectedCategory = catalog?.categories.includes(category) ? category : ''
  const entries = catalog?.listings.filter(item => (!selectedCategory || item.categories.includes(selectedCategory)) &&
    [item.name, item.creator, item.description, ...item.categories].some(value => value.toLocaleLowerCase().includes(query))) ?? []
  const openSource = (url: string) => { void api.openLink(url).catch(error => setNotice(formatError(error))) }

  function openLink(event: FormEvent) {
    event.preventDefault()
    const selected = grokListingSlug(link)
    if (!selected) { setLinkError('请粘贴 Grok Bot 官方市场的模板详情链接。'); return }
    setLinkOpen(false)
    setNotice('')
    setSlug(selected)
  }

  function updated(item: GrokListing) {
    return !!item.updatedAt && imported.some(agent => agent.grokTemplate?.slug === item.slug && agent.grokTemplate.updatedAt !== item.updatedAt)
  }

  return <>
    <div className="grok-market-toolbar">
      <Popover open={linkOpen} onOpenChange={value => { setLinkOpen(value); setLinkError('') }}>
        <PopoverTrigger asChild><Button type="button" variant="outline" size="sm"><Link2 size={14} />通过链接打开</Button></PopoverTrigger>
        <PopoverContent align="start" className="grok-link-popover">
          <form className="grok-market-link" onSubmit={openLink}>
            <label>Grok Bot 模板链接<Input type="url" required placeholder="https://x.ai/bot/marketplace/bots/…" value={link} maxLength={400}
              onChange={event => { setLink(event.target.value); setLinkError('') }} /></label>
            {linkError && <p className="team-error" role="alert">{linkError}</p>}
            <Button type="submit" variant="primary" size="sm" disabled={!link.trim()}>打开模板</Button>
          </form>
        </PopoverContent>
      </Popover>
      <Button type="button" variant="ghost" size="sm" onClick={() => setReload(value => value + 1)} disabled={loading}><RefreshCw size={14} />刷新市场</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => openSource(marketUrl)}>官方市场 <ArrowUpRight size={14} /></Button>
    </div>
    {notice && <p role="status" className="ecosystem-note">{notice}</p>}
    {catalogError && <p role="alert" className="team-error">{catalogError}</p>}
    {!!imported.length && <div className="grok-market-imported">
      {imported.map(agent => <Button key={agent.id} type="button" variant="outline" onClick={() => setSlug(agent.grokTemplate!.slug)} title="检查模板更新">
        {agent.name} · {agent.grokTemplateUpdateError ? '更新待处理' : agent.grokTemplate?.updateMode === 'automatic' ? '自动更新' :
          catalog?.listings.some(item => item.slug === agent.grokTemplate?.slug && item.updatedAt && item.updatedAt !== agent.grokTemplate.updatedAt) ? '有更新' : '手动更新'}
      </Button>)}
    </div>}
    {catalog ? <>
      <div className="grok-market-results">
        <p className="market-result-count" role="status">{entries.length} 个 Grok Bot 模板</p>
        <Select value={selectedCategory} aria-label="Grok Bot 模板分类" onChange={event => setCategory(event.target.value)}>
          <option value="">全部分类</option>
          {catalog.categories.map(item => <option key={item} value={item}>{item}</option>)}
        </Select>
      </div>
      <div className="ecosystem-grid" data-catalog="templates" aria-busy={loading}>
        {entries.map(item => <Button key={item.slug} type="button" variant="outline" className="agent-template-card" aria-label={`查看模板 ${item.name}`} onClick={() => { setNotice(''); setSlug(item.slug) }}>
          <span className="agent-template-card-heading"><MarketIdentity category={item.categories.find(group => group !== 'From Grok Bot Team') ?? 'ai-agent'} /><span><strong>{item.name}</strong>{item.creator && <small>{item.creator}</small>}</span></span>
          <span className="agent-template-description">{item.description}</span>
          <span className="agent-template-tags">{item.categories.map(group => <span key={group}>{group}</span>)}{updated(item) && <span>有更新</span>}</span>
        </Button>)}
      </div>
      {!entries.length && <p className="ecosystem-empty">没有找到匹配的 Grok Bot 模板。</p>}
    </> : loading && <LoadingSkeleton label="正在加载 Grok Bot 市场…" />}
    {slug && <GrokTemplateDialog key={slug} api={api} snapshot={snapshot} spaceId={spaceId} slug={slug} close={() => setSlug(undefined)}
      completed={(name, createdSpaceId, id, updated) => {
        setSlug(undefined)
        setNotice(updated ? `「${name}」已更新到最新模板。` : `「${name}」已导入。`)
        if (!updated) openAgent?.(createdSpaceId, id)
      }} />}
  </>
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
  if (creating) return <CreateAgentDialog api={api} snapshot={snapshot} template={preview.template} selectedSpace={spaceId ?? null}
    grokSkills={preview.skills.map(skill => skill.name)} close={() => setCreating(false)} created={(agent, createdSpaceId) => completed(agent.name, createdSpaceId, agent.id)} />

  const { listing, template, skills, routines, plugins, omittedSkills } = preview
  return <Modal title={template.name} onClose={closeWhenIdle} className="agent-template-dialog">
    <div className="agent-template-dialog-layout"><div className="agent-template-dialog-body">
      <div className="agent-template-detail-heading"><MarketIdentity category={listing.categories.find(group => group !== 'From Grok Bot Team') ?? 'ai-agent'} /><div><strong>{listing.creator}</strong><p>{listing.description}</p></div></div>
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
