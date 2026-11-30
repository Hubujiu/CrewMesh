import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { GrokTemplateMarket } from './AgentTemplateMarket'
import { SkillBatchImportDialog } from './SkillBatchImportDialog'
import { SkillFilePreview } from './SkillFilePreview'
import type { SkillPreviewFile } from './SkillFilePreview'
import { SkillAddMenu, SkillUrlImportDialog } from './SkillAdd'
import { SharedSkillEditor } from './SharedSpaceSkills'
import type { SharedSpaceSkillDetail } from '../../shared/space-skills'
import { SkillHubMarket } from './SkillHubMarket'
import { sortMarketEntries } from './market-browse'
import type { MarketSort } from './market-browse'
import './market-browse.css'
import './market-skill-detail.css'
import { Select } from './ui-kit/Select'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Checkbox } from './ui-kit/Checkbox'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Input } from './ui-kit/Input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { ArrowUpRight, BookOpen, Bot, Box, ChevronDown, Download, Globe2, Laptop, Link2, Plug, Plus, Search, Upload } from './ui-kit/icons'
import { maxAgentSkills } from '../../shared/assistant'
import type { AgentIdentity, SkillSourceRuntime } from '../../shared/assistant'
import { isSkillHubSourceUrl, maxSkillBytes, parseSkillMarkdown, skillCatalog, skillHubSourceUrl } from '../../shared/ecosystem'
import type { CatalogSkill, MarketSkillReference, SkillHubEntry, SkillHubPreview, SpaceSkill, SpaceSkillDetail, SpaceSkillInput } from '../../shared/ecosystem'
import { grokListingSlug } from '../../shared/grok-market'
import { AgentIcon } from './AgentIdentity'
import { Modal } from './Modal'
import { localRuntime, localRuntimeIds } from './local-runtimes'
import './ecosystem.css'

type EcosystemProps = { api: AssistantApi; snapshot: Snapshot; spaceId?: string | null }

function spacesForInstall(snapshot: Snapshot) {
  return snapshot.workspace.spaces.filter(space => space.role && space.role !== 'guest' && !space.archived)
}

function SkillBody({ body, files }: { body: string; files?: readonly SkillPreviewFile[] }) {
  return <SkillFilePreview body={body} files={files} />
}

type SkillDialogActions = { close: () => void; installed: (message: string) => void; openSkillLibrary?: (spaceId: string, libraryId: string) => void; openAgent?: (spaceId: string, agentId: string) => void }
const formatNumber = new Intl.NumberFormat('zh-CN')

function InstallSkillDialog({ api, snapshot, spaceId, skill, remote, categoryLabel, close, installed, openSkillLibrary, openAgent }: EcosystemProps & SkillDialogActions & {
  skill: Pick<CatalogSkill, 'id' | 'name' | 'description' | 'body' | 'supportFiles'>; remote?: SkillHubEntry; categoryLabel?: string
}) {
  const reference = useMemo<MarketSkillReference>(() => remote ? { provider: 'skillhub', previewId: skill.id } : skill.id, [remote, skill.id])
  const spaces = spacesForInstall(snapshot)
  const agents = snapshot.agents.filter(agent => agent.authorization.permission === 'manage' && !agent.authorization.archived &&
    (agent.skillInheritance !== 'parent' && agent.skillInheritance !== 'unavailable') && spaces.some(space => space.id === agent.authorization.spaceId))
  const [target, setTarget] = useState(`space:${spaces.find(space => space.id === spaceId)?.id ?? spaces[0]?.id ?? ''}`)
  const [pending, setPending] = useState(false)
  const [expandedDescription, setExpandedDescription] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [skillState, setSkillState] = useState<{key:string; value?: Awaited<ReturnType<AssistantApi['getMarketSkillState']>>; error?:string}>()
  const selectedSpace = spaces.find(item => `space:${item.id}` === target)
  const selectedAgent = agents.find(item => `agent:${item.id}` === target)
  const targetSpaceId = selectedSpace?.id ?? selectedAgent?.authorization.spaceId
  const stateKey = JSON.stringify([snapshot.account.current?.id, snapshot.workspace.organizationId, targetSpaceId, skill.id, refresh])
  useEffect(() => {
    let active = true
    void api.getMarketSkillState(targetSpaceId ?? null, reference).then(value => { if (active) setSkillState({key:stateKey,value}) }, reason => { if (active) setSkillState({key:stateKey,error:formatError(reason)}) })
    return () => { active = false }
  }, [api, targetSpaceId, reference, stateKey])
  const current = skillState?.key === stateKey ? skillState : undefined
  const installedSkill = current?.value?.installed
  const bound = !!selectedAgent && !!installedSkill && selectedAgent.skills.some(item => item.path === installedSkill.path)
  const atQuota = !!selectedAgent && selectedAgent.skills.length >= maxAgentSkills && !bound
  const canInstall = !pending && !!current?.value && !atQuota && !bound && !(selectedSpace && current.value.installed) && !!(selectedSpace || selectedAgent)

  async function install(event: FormEvent) {
    event.preventDefault()
    if (!canInstall) return
    setPending(true)
    setError('')
    try {
      if (selectedAgent) await api.attachMarketSkill(selectedAgent.id, reference)
      else if (selectedSpace) await api.installSpaceSkill(selectedSpace.id, reference)
      const message = `「${skill.name}」已添加到${selectedAgent ? ` Agent ${selectedAgent.name}` : `「${selectedSpace?.name}」的技能库`}。`
      installed(message)
    } catch (error) {
      setError(formatError(error))
    } finally {
      setRefresh(value => value + 1)
      setPending(false)
    }
  }

  return <Modal title={skill.name} onClose={() => { if (!pending) close() }} className="ecosystem-dialog skill-url-dialog market-skill-dialog" sharedId={`market-skill:${skill.id}`}>
    <form onSubmit={install} className="ecosystem-form skill-url-form"><div className="agent-fields skill-url-body">
      {remote && <div className="market-skill-source"><span className="ecosystem-tag">SkillHub</span>{categoryLabel && <span className="ecosystem-tag">{categoryLabel}</span>}
        <Button type="button" variant="ghost" size="sm" onClick={() => { void api.openLink(skillHubSourceUrl(remote.slug)).catch(reason => setError(formatError(reason))) }}>查看来源<ArrowUpRight size={14} /></Button>
        {(remote.stars !== undefined || remote.installs !== undefined) && <div className="market-skill-source-stats ecosystem-note" aria-label="SkillHub 统计">
          {remote.stars !== undefined && <span>收藏 {formatNumber.format(remote.stars)}</span>}{remote.installs !== undefined && <span>安装 {formatNumber.format(remote.installs)}</span>}
        </div>}
      </div>}
      <div className="market-skill-description">
        <p data-clamped={remote && skill.description.length > 160 && !expandedDescription ? 'true' : undefined}>{skill.description}</p>
        {remote && skill.description.length > 160 && <Button type="button" variant="ghost" size="sm" aria-expanded={expandedDescription}
          onClick={() => setExpandedDescription(value => !value)}>{expandedDescription ? '收起简介' : '展开简介'}</Button>}
      </div>
      <div className="market-skill-facts" data-remote={remote ? 'true' : undefined} aria-label="技能详情">
        <div><strong>{remote ? remote.publisher ?? '—' : 'CrewMesh'}</strong><small>发布者</small></div>
        {remote && <div><strong>{remote.downloads === undefined ? '—' : formatNumber.format(remote.downloads)}</strong><small>SkillHub 下载量</small></div>}
        <div><strong>{(skill.supportFiles?.length ?? 0) + 1}</strong><small>{remote ? '预览文件数' : '内置文件数'}</small></div>
        <div><strong>{remote?.version ?? current?.value?.catalog.revision.slice(0, 12) ?? '—'}</strong><small>{remote ? '发行版本' : '内置版本'}</small></div>
      </div>
      <SkillBody body={skill.body} files={skill.supportFiles} />
      </div><div className="market-skill-target">
      <label className="agent-field">添加到<Select aria-label="添加到" data-initial-focus value={target} onChange={event => { setTarget(event.target.value); setError('') }} disabled={pending || !spaces.length}>
        {!spaces.length && <option value="space:">没有可写入的空间</option>}
        {!!spaces.length && <optgroup label="空间技能库">{spaces.map(space => <option key={space.id} value={`space:${space.id}`}>{space.name}</option>)}</optgroup>}
        {!!agents.length && <optgroup label="Agent">{agents.map(agent => <option key={agent.id} value={`agent:${agent.id}`}>
          {agent.name} · {spaces.find(space => space.id === agent.authorization.spaceId)?.name}
        </option>)}</optgroup>}
      </Select></label>
      <div className="market-skill-install-feedback">
        <div className="market-skill-install-state" role={current?.error ? 'alert' : 'status'}>
          {current?.error ? <span className="team-error">无法读取安装状态。{current.error}</span>
            : !current ? <LoadingSkeleton label="正在读取技能信息…" />
            : targetSpaceId && current.value ? <>
              {installedSkill ? <><strong>已安装到空间技能库</strong><span>{installedSkill.fileCount} 个文件 · 版本 {installedSkill.sourceVersion ?? installedSkill.revision.slice(0, 12)}</span>{(installedSkill.revision !== current.value.catalog.revision || (remote && installedSkill.sourceVersion !== remote.version)) && <span>已安装内容与预览不同，本地内容会保留。</span>}{selectedAgent && <span>{bound ? '此 Agent 已绑定' : '此 Agent 尚未绑定'}</span>}</> : <strong>目标空间尚未安装</strong>}
              {atQuota && <span>此 Agent 已达到技能数量上限。</span>}
            </> : <span>没有可选的安装目标。</span>}
        </div>
        <Button type="button" variant="outline" size="sm" disabled={!current?.error} data-layout-hidden={!current?.error || undefined}
          onClick={() => setRefresh(value => value + 1)}>重试</Button>
      </div>
      <p className="ecosystem-note">技能保存在当前设备。选择 Agent 会同时安装到其空间技能库。</p>
      {error && <p role="alert" className="team-error">{error}</p>}
      </div><footer className="agent-dialog-actions skill-url-footer">
        {openSkillLibrary && <Button type="button" variant="outline" disabled={pending || !installedSkill || !targetSpaceId}
          data-layout-hidden={!installedSkill || !targetSpaceId || undefined}
          onClick={() => { if (installedSkill && targetSpaceId) openSkillLibrary(targetSpaceId, installedSkill.libraryId) }}>打开技能库</Button>}
        {openAgent && <Button type="button" variant="outline" disabled={pending || !selectedAgent || !bound}
          data-layout-hidden={!selectedAgent || !bound || undefined}
          onClick={() => { if (selectedAgent && bound) openAgent(selectedAgent.authorization.spaceId, selectedAgent.id) }}>打开 Agent</Button>}
        <Button type="button" className="secondary-button" disabled={pending} onClick={close}>关闭</Button>
        <Button type="submit" className="agent-primary market-skill-install-button" disabled={!canInstall}>
          <Download size={15} />{pending ? '正在添加…' : bound ? '已绑定' : selectedSpace && current?.value?.installed ? '已安装' : '添加技能'}
        </Button>
      </footer>
    </form>
  </Modal>
}

function SkillHubDetail({ api, entry, categoryLabel, refreshDirectory, ...props }: EcosystemProps & SkillDialogActions & { entry: SkillHubEntry; categoryLabel?: string; refreshDirectory: () => void }) {
  const [retry, setRetry] = useState(0)
  const [state, setState] = useState<{ attempt: number; preview?: SkillHubPreview; error?: string }>()
  useEffect(() => {
    let active = true
    void api.previewSkillHub(entry.slug, entry.version, entry.publisherHandle).then(preview => {
      if (active) setState({ attempt: retry, preview })
    }, error => {
      if (active) setState({ attempt: retry, error: formatError(error) })
    })
    return () => { active = false }
  }, [api, entry.slug, entry.version, entry.publisherHandle, retry])
  const current = state?.attempt === retry ? state : undefined
  if (current?.preview) {
    const { entry: remote, input, previewId } = current.preview
    return <InstallSkillDialog {...props} api={api} remote={remote} categoryLabel={categoryLabel} skill={{ ...input, id: previewId, name: remote.name, description: remote.description || input.description }} />
  }
  return <Modal title={entry.name} onClose={props.close} className="ecosystem-dialog skill-url-dialog market-skill-dialog">
    <div className="skill-url-form">
      <div className="agent-fields skill-url-body">{current?.error ? <p role="alert" className="team-error">{current.error}</p> : <LoadingSkeleton label="正在读取 SkillHub 技能包…" />}</div>
      <footer className="agent-dialog-actions skill-url-footer">
        <Button type="button" variant="outline" disabled={!current?.error} data-layout-hidden={!current?.error || undefined} onClick={refreshDirectory}>返回并刷新目录</Button>
        <Button type="button" className="secondary-button" onClick={props.close}>关闭</Button>
        <Button type="button" className="agent-primary market-skill-install-button" disabled={!current?.error} onClick={() => setRetry(value => value + 1)}>{current?.error ? '重试' : '添加技能'}</Button>
      </footer>
    </div>
  </Modal>
}

export function MarketPage({ api, snapshot, spaceId, openAgent, openSkillLibrary }: EcosystemProps & {
  openAgent?: (spaceId: string, agentId: string) => void; openSkillLibrary?: (spaceId: string, libraryId: string) => void
}) {
  const [tab, setTab] = useState<'skills' | 'templates'>('skills')
  const [source, setSource] = useState<'local' | 'skillhub'>('local')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState<MarketSort>('catalog')
  const [skill, setSkill] = useState<CatalogSkill>()
  const [remote, setRemote] = useState<{ entry: SkillHubEntry; categoryLabel?: string }>()
  const [directoryRevision, setDirectoryRevision] = useState(0)
  const [message, setMessage] = useState('')
  const categories = [...new Set(skillCatalog.map(item => item.category))]
  const query = search.trim().toLocaleLowerCase()
  const browsingSkillHub = tab === 'skills' && source === 'skillhub'
  const visible = sortMarketEntries(skillCatalog.filter(item => (!category || item.category === category) && [item.name, item.description, item.id, item.category].some(text => text.toLocaleLowerCase().includes(query))), sort)

  function changeTab(value: typeof tab) {
    setTab(value)
    setCategory('')
    setSearch('')
    setSort('catalog')
  }

  return <section className="ecosystem-page" aria-label="市场">
    <header className="ecosystem-heading"><h1>市场</h1><p>为 Agent 添加可复用的技能和角色指令。</p></header>
    <div className="ecosystem-toolbar">
      <SegmentedToggle
        ariaLabel="目录类型"
        value={tab}
        onValueChange={changeTab}
        options={[
          { value: 'skills', label: '技能', icon: <BookOpen size={16} /> },
          { value: 'templates', label: 'Grok Bot 模板', icon: <Bot size={16} /> },
        ]}
      />
      {tab === 'skills' && (
        <SegmentedToggle
          className="market-sources"
          ariaLabel="技能来源"
          value={source}
          onValueChange={next => { setSource(next); setMessage('') }}
          options={[
            { value: 'local', label: '内置技能', icon: <Box size={16} /> },
            { value: 'skillhub', label: 'SkillHub', icon: <Globe2 size={16} /> },
          ]}
        />
      )}
      {!browsingSkillHub && <label className="ecosystem-search"><Search size={16} /><Input type="search" aria-label={tab === 'skills' ? '搜索市场技能' : '搜索 Grok Bot 模板'}
        placeholder={tab === 'skills' ? '搜索技能' : '搜索 Grok Bot 模板'} value={search} onChange={event => setSearch(event.target.value)} /></label>}
    </div>
    {message && <p className="ecosystem-success" role="status">{message}</p>}
    {tab === 'templates' ? <GrokTemplateMarket key={snapshot.workspace.organizationId} api={api} snapshot={snapshot} spaceId={spaceId} search={search} openAgent={openAgent} /> : browsingSkillHub ? <SkillHubMarket api={api} refreshKey={directoryRevision} onOpen={(entry, categoryLabel) => { setMessage(''); setRemote({ entry, categoryLabel }) }} /> : <>
    {!query && !category && <section className="market-discovery" aria-label="按类别浏览技能">
      <div className="market-discovery-heading"><h2>探索技能</h2><p>从本机内置目录按类别浏览</p></div>
      <div className="market-discovery-grid">{categories.map(group => {
        const groupItems = skillCatalog.filter(item => item.category === group)
        return <section key={group} className="market-discovery-group">
          <div className="market-discovery-group-header"><h3>{group}</h3><Button type="button" className="project-text-button" onClick={() => setCategory(group)}>查看全部 {groupItems.length} 项</Button></div>
          <ul>{groupItems.slice(0, 4).map(item => <li key={item.id}><Button type="button" variant="ghost" onClick={() => { setMessage(''); setSkill(item) }}><BookOpen size={15} /><span>{item.name}</span></Button></li>)}</ul>
        </section>
      })}</div>
    </section>}
    <div className="market-filter-row">
      <SegmentedToggle
        size="sm"
        className="ecosystem-tags"
        ariaLabel="按类别筛选"
        value={category}
        onValueChange={setCategory}
        options={[
          { value: '', label: '全部' },
          ...categories.map(item => ({ value: item, label: item })),
        ]}
      />
      <label className="market-sort">排序<Select aria-label="市场排序" value={sort} onChange={event => setSort(event.target.value as MarketSort)}>
        <option value="catalog">目录顺序</option><option value="name-asc">名称升序</option><option value="name-desc">名称降序</option><option value="category">类别</option>
      </Select></label>
    </div>
    <p className="market-result-count" role="status">{query || category ? '符合条件的' : '目录中'}技能：{visible.length} 项</p>
    <div className="ecosystem-grid" data-catalog={tab}>
      {visible.map(item => <Button key={item.id} type="button" className="ecosystem-card" data-shared-source={`market-skill:${item.id}`} onClick={() => {
        setMessage('')
        setSkill(item)
      }}>
        <span className="ecosystem-icon" aria-hidden="true"><BookOpen size={21} /></span>
        <strong>{item.name}</strong><span className="ecosystem-tag">{item.category}</span>
        <p>{item.description}</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" />
      </Button>)}
    </div>
    {!visible.length && <p className="ecosystem-empty">没有找到匹配的技能。</p>}
    </>}
    {skill && <InstallSkillDialog key={skill.id} api={api} snapshot={snapshot} spaceId={spaceId} skill={skill} close={() => setSkill(undefined)}
      installed={setMessage} openSkillLibrary={openSkillLibrary} openAgent={openAgent} />}
    {remote && <SkillHubDetail key={JSON.stringify([remote.entry.slug, remote.entry.version, remote.entry.publisherHandle])} {...remote} api={api} snapshot={snapshot} spaceId={spaceId}
      refreshDirectory={() => { setRemote(undefined); setDirectoryRevision(value => value + 1) }}
      close={() => setRemote(undefined)} installed={setMessage} openSkillLibrary={openSkillLibrary} openAgent={openAgent} />}
  </section>
}

function EditSkillDialog({ api, spaceId, item, close, saved, initialFile = false }: {
  api: AssistantApi; spaceId: string; item?: SpaceSkillDetail; close: () => void; saved: () => void; initialFile?: boolean
}) {
  const [input, setInput] = useState<SpaceSkillInput>(item
    ? { id: item.libraryId, name: item.name, description: item.description ?? '', body: item.body, supportFiles: item.supportFiles }
    : { name: '', description: '', body: '' })
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [fileName, setFileName] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setFileName(file.name)
    setWorking(true)
    setError('')
    try {
      const isZip = file.name.toLowerCase().endsWith('.zip')
      if ((!isZip && file.name.toUpperCase() !== 'SKILL.MD') || file.size > (isZip ? 1024 * 1024 : maxSkillBytes)) throw new Error('请选择 16 KB 以内的 SKILL.md 或 1 MB 以内的 ZIP。')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const parsed = isZip ? await api.parseSkillArchive(bytes) : parseSkillMarkdown(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      setInput(before => ({ ...before, name: parsed.name || before.name, description: parsed.description || before.description, body: parsed.body, supportFiles: parsed.supportFiles ?? [] }))
    } catch (error) {
      setError(formatError(error))
    } finally {
      setWorking(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (working) return
    setWorking(true)
    setError('')
    try {
      const { supportFiles: _supportFiles, ...fields } = input
      await api.saveSpaceSkill(spaceId, item ? fields : input)
      saved()
    } catch (error) {
      setError(formatError(error))
    } finally {
      setWorking(false)
    }
  }

  return <Modal title={item ? '编辑技能' : '创建技能'} onClose={() => { if (!working) close() }} className="ecosystem-dialog skill-url-dialog">
    <form onSubmit={save} className="ecosystem-form skill-url-form"><div className="skill-url-body">
      <fieldset disabled={working} className="agent-fields">
        <label className="agent-field">名称<Input data-initial-focus={!initialFile || undefined} required maxLength={80} value={input.name}
          onChange={event => setInput(before => ({ ...before, name: event.target.value }))} /></label>
        <label className="agent-field">简介<Input maxLength={240} value={input.description}
          onChange={event => setInput(before => ({ ...before, description: event.target.value }))} /></label>
        <SkillFilePreview body={input.body} files={input.supportFiles} disabled={working} onBodyChange={body => setInput(before => ({ ...before, body }))} />
        {!item && <div className="ecosystem-file"><Button type="button" variant="outline" data-initial-focus={initialFile || undefined} disabled={working} onClick={() => fileInput.current?.click()}><Upload size={16} />从 SKILL.md 或 ZIP 读取</Button>
          <input ref={fileInput} type="file" hidden accept=".md,.zip,text/markdown,application/zip" onChange={importFile} />
          <span role="status">{fileName ? `已选择：${fileName}` : '尚未选择文件'}</span></div>}
      </fieldset>
      <p className="ecosystem-note">技能正文将提供给绑定此技能的 Agent，文件最大 16 KB。</p>
      {error && <p className="team-error" role="alert">{error}</p>}
      </div><footer className="agent-dialog-actions skill-url-footer">
        <Button type="button" className="secondary-button" onClick={close} disabled={working}>取消</Button>
        <Button type="submit" className="agent-primary" disabled={working || !input.name.trim() || !input.body.trim()}>{working ? '处理中…' : '保存技能'}</Button>
      </footer>
    </form>
  </Modal>
}

function ImportRuntimeSkillsDialog({ api, snapshot, spaceId, close, imported }: { api: AssistantApi; snapshot: Snapshot; spaceId: string; close: () => void; imported: (count: number) => void }) {
  const [source, setSource] = useState<SkillSourceRuntime>('codex')
  const sourceName = localRuntime(snapshot, source).name
  const [skills, setSkills] = useState<Awaited<ReturnType<AssistantApi['runtimeSkills']>>>()
  const [selected, setSelected] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [preview, setPreview] = useState<Awaited<ReturnType<AssistantApi['previewCodexSkillImport']>>>()
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const working = loading || pending
  useEffect(() => {
    let current = true
    void api.runtimeSkills(undefined, source).then(value => { if (current) setSkills(value) }, error => { if (current) setError(formatError(error)) }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [api, source])
  const visible = skills?.filter(skill => `${skill.name} ${skill.description ?? ''} ${skill.path}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const visiblePaths = visible?.map(skill => skill.path) ?? []
  const visibleSelected = visiblePaths.filter(path => selected.includes(path))
  const remaining = Math.max(0, 20 - selected.length)
  const available = visiblePaths.filter(path => !selected.includes(path)).slice(0, remaining)
  async function run(action: () => Promise<void>) {
    setPending(true); setError('')
    try { await action() } catch (error) { setError(formatError(error)) } finally { setPending(false) }
  }
  return <Modal title="从本地机器复制" onClose={() => { if (!pending) close() }} className="ecosystem-dialog codex-import-dialog">
    <div className="codex-import-content">
    <p className="ecosystem-note">预览所选技能的正文、脚本和参考资料，再导入当前空间。一次最多选择 20 个技能。</p>
    <p role={error ? 'alert' : 'status'} className={error ? 'team-error codex-import-status' : 'codex-import-status'}>
      {error || (working ? loading ? `正在查找 ${sourceName} 技能…` : '正在处理…'
        : !preview && skills && !visible?.length ? skills.length ? '没有匹配的技能。' : `${sourceName} 没有发现可导入的技能。` : '')}
    </p>
    {!preview && <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" variant="outline" className="runtime-skill-source" aria-label="技能来源" disabled={pending}>
          <Laptop size={17} aria-hidden="true" /><span><strong>{sourceName}</strong><small>{snapshot.runtime.machine}（本机）</small></span><ChevronDown size={15} aria-hidden="true" />
        </Button></DropdownMenuTrigger>
        <DropdownMenuContent aria-label="选择技能来源" align="start" className="runtime-skill-source-menu">
          <DropdownMenuLabel>{snapshot.runtime.machine}（本机）</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={source} onValueChange={value => {
            const next = localRuntimeIds.find(id => id === value)
            if (!next || next === source) return
            setSkills(undefined); setSelected([]); setPreview(undefined); setError(''); setLoading(true); setSource(next)
          }}>
            {localRuntimeIds.map(id => <DropdownMenuRadioItem key={id} value={id}>{localRuntime(snapshot, id).name}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <label className="ecosystem-search"><Search size={16} aria-hidden="true" /><Input data-initial-focus type="search" aria-label="搜索技能" placeholder="搜索技能" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="codex-import-selection"><span>已选择 {selected.length} / 20 个技能</span>
        <Button type="button" className="secondary-button codex-import-select-results" disabled={working || !available.length}
          onClick={() => setSelected(before => [...before, ...available])}>选择当前结果前 {available.length} 项</Button>
        <Button type="button" className="secondary-button" disabled={working || !visibleSelected.length}
          onClick={() => setSelected(before => before.filter(path => !visiblePaths.includes(path)))}>清空当前结果选择</Button>
      </div>
      <div className="ecosystem-list">{visible?.map(skill => <label key={skill.path} className="ecosystem-list-row">
        <Checkbox aria-label={`选择 ${skill.name}`} checked={selected.includes(skill.path)} disabled={working || (!selected.includes(skill.path) && selected.length >= 20)} onCheckedChange={checked => setSelected(before => checked === true ? [...before, skill.path] : before.filter(path => path !== skill.path))} />
        <span className="ecosystem-list-description"><strong>{skill.name}</strong><small title={skill.description || skill.path}>{skill.description || skill.path}</small></span>
      </label>)}</div>
    </>}
    {preview && <div className="codex-import-preview"><Accordion type="single" collapsible defaultValue={preview[0]?.path}>
      {preview.map(item => <AccordionItem key={item.path} value={item.path}>
        <AccordionTrigger><span className="codex-import-package-name">{item.name}</span><small>{(item.supportFiles?.length ?? 0) + 1} 个文件</small></AccordionTrigger>
        <AccordionContent className="codex-import-package">
          {item.description && <p className="team-muted">{item.description}</p>}
          <SkillBody body={item.body} files={item.supportFiles} />
        </AccordionContent>
      </AccordionItem>)}
    </Accordion></div>}
    <footer className="agent-dialog-actions">
      <Button type="button" className="secondary-button" disabled={pending} onClick={() => preview ? setPreview(undefined) : close()}>{preview ? '返回选择' : '取消'}</Button>
      {preview ? <Button type="button" className="agent-primary" disabled={working} onClick={() => void run(async () => { const count = await api.importCodexSkills(spaceId, source); imported(count) })}>确认导入 {preview.length} 个技能</Button>
        : <Button type="button" className="agent-primary" disabled={working || !selected.length} onClick={() => void run(async () => setPreview(await api.previewCodexSkillImport(spaceId, selected, source)))}>预览所选技能</Button>}
    </footer>
    </div>
  </Modal>
}

export function SpaceSkillsPage(props: EcosystemProps & { openMarket?: () => void; openIntegrations?: (spaceId: string) => void; selectedSkillId?: string }) {
  const spaces = props.snapshot.workspace.spaces.filter(space => space.role)
  const [selected, setSelected] = useState('')
  const space = props.spaceId ? spaces.find(item => item.id === props.spaceId) : spaces.find(item => item.id === selected) ?? spaces[0]
  const libraryScope = JSON.stringify([props.snapshot.account.current?.id, props.snapshot.workspace.organizationId, space?.id])
  return <section className="ecosystem-page" aria-label="空间技能">
    <header className="ecosystem-heading"><h1>空间技能</h1><p>{props.snapshot.workspace.supportsSharedSpaceSkills ? '管理空间共享技能与当前设备的本机技能。' : '为当前设备的空间 Agent 管理技能文件。'}</p></header>
    {!!spaces.length && !props.spaceId && <label className="agent-field ecosystem-space-select">空间
      <Select value={space?.id ?? ''} onChange={event => setSelected(event.target.value)}>{spaces.map(item =>
        <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
    </label>}
    {space && <SkillLibraryPage key={libraryScope} {...props} spaceId={space.id} canEdit={!space.archived && space.role !== 'guest'} />}
    {!space && <p className="ecosystem-empty">{props.spaceId ? '当前空间的技能库不可访问。' : '加入空间后即可查看技能库。'}</p>}
  </section>
}

function SkillBindingList({ users, scope }: { users: readonly AgentIdentity[]; scope: string }) {
  return <>
    <p className="ecosystem-note">{scope}{users.length ? ` · ${users.length} 个 Agent 绑定` : ' · 暂无可见绑定'}</p>
    {!!users.length && <ul className="ecosystem-template-skills skill-library-bound-agents" aria-label="绑定此技能的 Agent">
      {users.map(agent => <li key={agent.id}><AgentIcon agent={agent} size={12} />{agent.name}</li>)}
    </ul>}
  </>
}

function SkillLibraryPage({ api, snapshot, spaceId, canEdit, openMarket, openIntegrations, selectedSkillId }: EcosystemProps & {
  spaceId: string; canEdit: boolean; openMarket?: () => void; openIntegrations?: (spaceId: string) => void; selectedSkillId?: string
}) {
  const [revision, setRevision] = useState(0)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<'name' | 'bindings'>('bindings')
  const [author, setAuthor] = useState('all')
  const [usage, setUsage] = useState<'all' | 'bound' | 'unbound'>('all')
  const [state, setState] = useState<{ revision: number; skills?: SpaceSkill[]; error?: string }>()
  const [editor, setEditor] = useState(false)
  const [initialFile, setInitialFile] = useState(false)
  const [batchImport, setBatchImport] = useState(false)
  const [urlImport, setUrlImport] = useState(false)
  const [importingRuntime, setImportingRuntime] = useState(false)
  const [opened, setOpened] = useState<SpaceSkillDetail>()
  const [notice, setNotice] = useState('')
  const [opening, setOpening] = useState('')
  const [sharedEditor, setSharedEditor] = useState(false)
  const [sharedOpened, setSharedOpened] = useState<SharedSpaceSkillDetail>()
  const [sharedBusy, setSharedBusy] = useState(false)
  const [sharedDeleting, setSharedDeleting] = useState(false)
  const [sharedError, setSharedError] = useState('')
  const [sharedNotice, setSharedNotice] = useState('')
  const sharedSupported = snapshot.workspace.supportsSharedSpaceSkills
  const activeOrganization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const canEditShared = !!sharedSupported && canEdit && !!activeOrganization && activeOrganization.role !== 'guest'
  const shared = (snapshot.workspace.sharedSpaceSkills ?? []).filter(item => item.spaceId === spaceId)
  const sharedCurrent = sharedOpened && shared.find(item => item.id === sharedOpened.id)
  const sharedRevisionChanged = !!sharedCurrent && sharedCurrent.revision !== sharedOpened?.revision
  const canManageShared = canEditShared && !!sharedCurrent?.canManage && !sharedRevisionChanged
  const batchReturnFocus = useRef<HTMLButtonElement | undefined>(undefined)
  useEffect(() => {
    if (opened || sharedOpened) return
    const trigger = batchReturnFocus.current
    batchReturnFocus.current = undefined
    if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  }, [opened, sharedOpened])
  useEffect(() => {
    let current = true
    void api.listSpaceSkills(spaceId).then(skills => {
      if (current) setState({ revision, skills })
    }, error => {
      if (current) setState({ revision, error: formatError(error) })
    })
    return () => { current = false }
  }, [api, spaceId, revision])
  useEffect(() => {
    if (!selectedSkillId) return
    let current = true
    setOpening(selectedSkillId)
    void api.readSpaceSkill(spaceId, selectedSkillId).then(detail => { if (current) setOpened(detail) }, error => { if (current) setNotice(formatError(error)) }).finally(() => { if (current) setOpening('') })
    return () => { current = false }
  }, [api, spaceId, selectedSkillId])
  const query = search.trim().toLocaleLowerCase()
  const skills = state?.skills
  const spaceAgents = snapshot.agents.filter(agent => agent.authorization.spaceId === spaceId && !agent.authorization.archived)
  const localAgents = spaceAgents.filter(agent => agent.authorization.permission === 'manage' && agent.machineId === 'local' && agent.skillInheritance !== 'unavailable')
  const localUsers = (item: SpaceSkill) => localAgents.filter(agent => agent.skills.some(skill => skill.path === item.path))
  const sharedUsers = (id: string) => spaceAgents.filter(agent => agent.authorization.sharedSkills?.skillIds.includes(id))
  const authorName = (id: string) => snapshot.workspace.members.find(member => member.id === id)?.name ?? (snapshot.account.current?.id === id ? snapshot.account.current.name : '不可见的账号')
  const authors = [...new Set([...(skills?.flatMap(skill => skill.addedById ? [skill.addedById] : []) ?? []), ...shared.map(skill => skill.addedById)])]
  const visible = [
    ...shared.map(item => ({ kind: 'shared' as const, key: `shared:${item.id}`, item, users: sharedUsers(item.id) })),
    ...(skills ?? []).map(item => ({ kind: 'local' as const, key: `local:${item.libraryId}`, item, users: localUsers(item) })),
  ].filter(({ item, users }) => `${item.name} ${item.description ?? ''}`.toLocaleLowerCase().includes(query) &&
    (author === 'all' || (author === 'unknown' ? !item.addedById : item.addedById === author)) &&
    (usage === 'all' || (usage === 'bound' ? users.length > 0 : users.length === 0)))
    .sort((a, b) => (sort === 'bindings' ? b.users.length - a.users.length : 0) ||
      a.item.name.localeCompare(b.item.name, 'zh-CN') || a.key.localeCompare(b.key))

  async function read(id: string) {
    setOpening(id)
    setNotice('')
    try {
      setOpened(await api.readSpaceSkill(spaceId, id))
    } catch (error) {
      setNotice(formatError(error))
    } finally {
      setOpening('')
    }
  }

  async function loadShared(id: string, isCurrent: () => boolean = () => true) {
    const { sharedSpaceSkill } = await api.workspaceCommand({ type: 'spaceSkill.read', spaceId, id })
    if (!sharedSpaceSkill) throw new Error('无法读取共享技能。')
    if (!isCurrent()) throw new Error('账号、组织、空间或权限已变更。')
    setSharedOpened(sharedSpaceSkill)
    setSharedEditor(false)
    setSharedDeleting(false)
  }

  async function readShared(id: string) {
    if (sharedBusy) return
    setSharedBusy(true)
    setSharedError('')
    setSharedNotice('')
    try {
      await loadShared(id)
    } catch (error) {
      setSharedError(formatError(error))
    } finally {
      setSharedBusy(false)
    }
  }

  function reloadShared() {
    if (sharedOpened) void readShared(sharedOpened.id)
  }

  function createShared() {
    setSharedOpened(undefined)
    setSharedError('')
    setSharedNotice('')
    setSharedEditor(true)
  }

  async function deleteShared() {
    if (!sharedOpened || !canManageShared || sharedBusy) return
    setSharedBusy(true)
    setSharedError('')
    try {
      await api.workspaceCommand({ type: 'spaceSkill.delete', spaceId, id: sharedOpened.id, ifRevision: sharedOpened.revision })
      setSharedDeleting(false)
      setSharedOpened(undefined)
      setSharedNotice('共享技能已删除。')
    } catch (error) {
      setSharedError(formatError(error))
    } finally {
      setSharedBusy(false)
    }
  }

  async function openUploadedSkill(destination: 'local' | 'shared', id: string, isCurrent: () => boolean, returnFocus?: HTMLButtonElement) {
    if (destination === 'shared') {
      await loadShared(id, isCurrent)
      setSharedError('')
      setSharedNotice('')
    } else {
      const detail = await api.readSpaceSkill(spaceId, id)
      if (!isCurrent()) throw new Error('账号、组织、空间或权限已变更。')
      setOpened(detail)
    }
    batchReturnFocus.current = returnFocus
    if (!returnFocus) setBatchImport(false)
  }

  function closeSkill() {
    setOpened(undefined)
  }

  return <>
    {openIntegrations && (
      <SegmentedToggle
        className="ecosystem-resource-tabs"
        ariaLabel="空间资源"
        value="skills"
        onValueChange={next => { if (next === 'integrations') openIntegrations(spaceId) }}
        options={[
          { value: 'skills', label: '技能', icon: <BookOpen size={16} /> },
          { value: 'integrations', label: '连接器', icon: <Plug size={16} /> },
        ]}
      />
    )}
    <div className="ecosystem-toolbar">
      <label className="ecosystem-search"><Search size={16} aria-hidden="true" /><Input type="search" aria-label="搜索空间技能" placeholder="搜索技能库"
        value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="team-inline">
        {!canEdit && openMarket && <Button type="button" className="secondary-button" onClick={openMarket}>浏览市场</Button>}
        {canEdit && <SkillAddMenu options={[
          ...(canEditShared ? [{ id: 'shared', label: '创建空间共享技能', description: '为此空间编写共享 SKILL.md', icon: <Plus size={17} />, action: createShared, transfersFocus: true }] : []),
          ...(openMarket ? [{ id: 'market', label: '从技能市场添加', description: '浏览内置技能与 Agent 模板', icon: <BookOpen size={17} />, action: openMarket }] : []),
          { id: 'manual', label: snapshot.workspace.supportsSharedSpaceSkills ? '创建本机技能' : '手动创建', description: '编写并保存到此电脑的 SKILL.md', icon: <Plus size={17} />, action: () => { setInitialFile(false); setOpened(undefined); setEditor(true) }, transfersFocus: true },
          { id: 'file', label: '上传技能文件', description: api.saveSpaceSkillBatchItem ? '从文件或技能文件夹预览并批量上传' : '从本地 SKILL.md 或 ZIP 读取', icon: <Upload size={17} />, action: () => { if (api.saveSpaceSkillBatchItem) setBatchImport(true); else { setInitialFile(true); setOpened(undefined); setEditor(true) } }, transfersFocus: true },
          { id: 'url', label: '通过 URL 导入', description: '预览 Skills.sh 技能后保存', icon: <Link2 size={17} />, action: () => setUrlImport(true), transfersFocus: true },
          { id: 'runtime', label: '从 Runtime 导入', description: '预览并复制本机运行时的技能文件', icon: <Laptop size={17} />, action: () => setImportingRuntime(true), transfersFocus: true },
        ]} />}
      </div>
    </div>
    <div className="team-inline" aria-label="技能库筛选和排序">
      <label>排序<Select aria-label="技能库排序" value={sort} onChange={event => setSort(event.target.value as 'name' | 'bindings')}><option value="bindings">按使用量</option><option value="name">按名称</option></Select></label>
      <label>绑定情况<Select aria-label="技能绑定情况" value={usage} onChange={event => setUsage(event.target.value as 'all' | 'bound' | 'unbound')}><option value="all">全部</option>
        <option value="bound">{sharedSupported ? '有绑定' : '有本机绑定'}</option><option value="unbound">{sharedSupported ? '无绑定' : '无本机绑定'}</option></Select></label>
      <label>添加者<Select aria-label="技能添加者" value={author} onChange={event => setAuthor(event.target.value)}><option value="all">所有添加者</option>{authors.map(id => <option key={id} value={id}>{authorName(id)}</option>)}{skills?.some(item => !item.addedById) && <option value="unknown">未记录</option>}</Select></label>
    </div>
    <p className="ecosystem-note">使用量按当前账号可查看的 Agent 绑定计算。</p>
    <div className="skill-library-feedback">
      <p className={state?.error ? 'team-error' : 'ecosystem-note'} role={state?.error ? 'alert' : 'status'}>
        {state?.revision !== revision ? <LoadingSkeleton label="正在读取技能库…" /> : state.error || (visible.length ? '' : skills?.length || shared.length ? '没有找到匹配的技能。' : '技能库为空。创建技能，或从市场添加。')}
      </p>
      <Button type="button" className="secondary-button" disabled={state?.revision !== revision || !state.error}
        data-layout-hidden={state?.revision !== revision || !state.error || undefined} onClick={() => setRevision(value => value + 1)}>重试</Button>
      {openMarket && canEdit && <Button type="button" className="secondary-button" disabled={!skills || !!skills.length || !!shared.length}
        data-layout-hidden={!skills || !!skills.length || !!shared.length || undefined} onClick={openMarket}>浏览市场</Button>}
    </div>
    {notice && <p role="alert" className="team-error">{notice}</p>}
    {!sharedOpened && !sharedEditor && sharedNotice && <p role="status">{sharedNotice}</p>}
    {!sharedOpened && !sharedEditor && sharedError && <p role="alert" className="team-error">{sharedError}</p>}
    <div className="ecosystem-list skill-library-results" aria-busy={state?.revision !== revision}>
      {visible.map(row => {
        const { item, users } = row
        const source = row.kind === 'shared' ? '空间共享'
          : isSkillHubSourceUrl(row.item.sourceUrl) ? 'SkillHub' : row.item.sourceUrl ? (grokListingSlug(row.item.sourceUrl) ? 'Grok Bot' : 'Skills.sh') : row.item.source === 'market' ? '市场' : '本机技能'
        const fileCount = row.kind === 'local' ? row.item.fileCount : row.item.fileCount ?? 1
        return <Button type="button" className="ecosystem-list-row skill-library-row" key={row.key} disabled={row.kind === 'shared' ? sharedBusy : !!opening}
          onClick={() => void (row.kind === 'shared' ? readShared(row.item.id) : read(row.item.libraryId))}>
          <span className="ecosystem-icon"><BookOpen size={20} aria-hidden="true" /></span>
          <span className="ecosystem-list-description"><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}
            <span className="skill-library-meta">
              <span>{users.length ? `${users.length} 个 Agent 绑定` : '暂无可见绑定'}</span>
              {!!users.length && <span className="skill-library-avatars" aria-hidden="true" title={users.map(agent => agent.name).join('、')}>
                {users.slice(0, 3).map(agent => <AgentIcon key={agent.id} agent={agent} size={11} />)}
                {users.length > 3 && <span>+{users.length - 3}</span>}
              </span>}
              <span>{item.addedById ? `由 ${authorName(item.addedById)} 添加` : '添加者未记录'}</span>
            </span>
          </span>
          <span className="skill-library-type"><span className="ecosystem-tag">{source}</span>
            {fileCount !== undefined && <span className="ecosystem-note">{fileCount} 个文件</span>}
          </span>
        </Button>
      })}
    </div>
    {sharedEditor && <SharedSkillEditor api={api} spaceId={spaceId} item={sharedOpened}
      allowed={sharedOpened ? canManageShared : canEditShared}
      reload={sharedOpened && sharedCurrent?.canManage ? reloadShared : undefined} reloadError={sharedError}
      close={() => setSharedEditor(false)} saved={item => {
        setSharedEditor(false)
        setSharedOpened(item)
        setSharedError('')
        setSharedNotice('共享技能已保存。')
      }} />}
    {sharedOpened && !sharedEditor && (sharedDeleting
      ? <Modal title="删除共享技能" onClose={() => { if (!sharedBusy) setSharedDeleting(false) }}>
        <div className="team-form">
          <p>删除「{sharedOpened.name}」将解除所有 Agent 绑定。此操作无法撤销。</p>
          {sharedError && <p className="team-error" role="alert">{sharedError}</p>}
          {sharedRevisionChanged && <p role="alert" className="team-error">技能已更新，请重新载入。</p>}
          <div className="team-actions">
            <Button type="button" variant="outline" disabled={sharedBusy} onClick={() => setSharedDeleting(false)}>取消</Button>
            {sharedCurrent?.canManage && sharedRevisionChanged && <Button type="button" variant="outline" disabled={sharedBusy} onClick={reloadShared}>重新载入共享技能</Button>}
            <Button type="button" variant="destructive" disabled={sharedBusy || !canManageShared} onClick={() => void deleteShared()}>确认删除共享技能</Button>
          </div>
        </div>
      </Modal>
      : <Modal title={sharedOpened.name} onClose={() => { setSharedOpened(undefined); setSharedError(''); setSharedNotice('') }} className="ecosystem-dialog skill-url-dialog">
        <div className="skill-url-form">
          <div className="agent-fields skill-url-body">
            {sharedCurrent ? <>
              {sharedOpened.description && <p>{sharedOpened.description}</p>}
              <SkillBody body={sharedOpened.body} files={sharedOpened.supportFiles} />
              <SkillBindingList users={sharedUsers(sharedOpened.id)} scope={`空间共享 · 由 ${authorName(sharedOpened.addedById)} 添加`} />
            </> : <p role="status">此共享技能已不可访问，或仍在同步。</p>}
            {sharedNotice && <p role="status">{sharedNotice}</p>}
            {sharedError && <p role="alert" className="team-error">{sharedError}</p>}
            {sharedRevisionChanged && <p role="status" className="team-muted">技能已更新。</p>}
          </div>
          {sharedCurrent && <footer className="agent-dialog-actions skill-url-footer">
            {sharedRevisionChanged ? <Button type="button" variant="outline" disabled={sharedBusy} onClick={reloadShared}>重新载入共享技能</Button>
              : canManageShared && <>
                <Button type="button" variant="outline" disabled={sharedBusy} onClick={() => { setSharedError(''); setSharedDeleting(true) }}>删除共享技能</Button>
                <Button type="button" variant="primary" disabled={sharedBusy} onClick={() => setSharedEditor(true)}>编辑共享技能</Button>
              </>}
          </footer>}
        </div>
      </Modal>)}
    {batchImport && <SkillBatchImportDialog api={api} snapshot={snapshot} spaceId={spaceId} canEdit={canEdit}
      canShare={canEditShared && snapshot.workspace.supportsSharedSkillPackages === true} existing={skills}
      close={() => setBatchImport(false)} changed={() => setRevision(value => value + 1)} openSkill={openUploadedSkill} />}
    {urlImport && <SkillUrlImportDialog api={api} spaceId={spaceId} close={() => setUrlImport(false)} saved={skill => { setUrlImport(false); setNotice(`已保存「${skill.name}」。`); setRevision(value => value + 1) }} />}
    {importingRuntime && <ImportRuntimeSkillsDialog api={api} snapshot={snapshot} spaceId={spaceId} close={() => setImportingRuntime(false)} imported={count => { setImportingRuntime(false); setNotice(`已导入 ${count} 个技能。`); setRevision(value => value + 1) }} />}
    {editor ? <EditSkillDialog api={api} spaceId={spaceId} item={opened} initialFile={initialFile} close={() => setEditor(false)} saved={() => {
      setEditor(false)
      closeSkill()
      setRevision(value => value + 1)
    }} /> : opened && <Modal title={opened.name} onClose={closeSkill} className="ecosystem-dialog skill-url-dialog">
      <div className="skill-url-form"><div className="agent-fields skill-url-body">
      {opened.description && <p>{opened.description}</p>}
      <p className="ecosystem-note" data-layout-hidden={!opened.sourceUrl || undefined}>来源 <Button type="button" className="project-text-button" title={opened.sourceUrl} disabled={!opened.sourceUrl}
        onClick={() => { if (opened.sourceUrl) void api.openLink(opened.sourceUrl).catch(error => setNotice(formatError(error))) }}>在 {opened.sourceUrl && grokListingSlug(opened.sourceUrl) ? 'Grok Bot' : isSkillHubSourceUrl(opened.sourceUrl) ? 'SkillHub' : 'Skills.sh'} 查看</Button>{opened.sourceVersion && ` · 发行版本 ${opened.sourceVersion}`}</p>
      <SkillBody body={opened.body} files={opened.supportFiles} />
      <SkillBindingList users={localUsers(opened)} scope={`本机技能 · 添加者 ${opened.addedById ? authorName(opened.addedById) : '未记录'}`} />
      </div>{canEdit && <footer className="agent-dialog-actions skill-url-footer" data-layout-hidden={opened.source !== 'library' || undefined}>
        <Button type="button" className="agent-primary" disabled={opened.source !== 'library'} onClick={() => setEditor(true)}>编辑技能</Button>
      </footer>}
      </div>
    </Modal>}
  </>
}



