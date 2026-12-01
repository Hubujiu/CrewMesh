import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, BookOpen, Bot, Bug, CheckCircle2, CircleHelp, Clipboard, FileText, GitFork, Plug, Plus, Search } from './ui-kit/icons'
import { gitLabLabels } from '../../shared/gitlab'
import type { GitLabKind } from '../../shared/gitlab'
import { connectorCatalog } from '../../shared/ecosystem'
import type { ConnectorDefinition, ConnectorSetup } from '../../shared/ecosystem'
import { GitHubAccount } from './GitHubAccount'
import { LinearConnection } from './LinearConnection'
import { GitHubTaskSettings } from './GitHubTaskSettings'
import { Modal } from './Modal'
import { SlackIntegrationDetails } from './SlackIntegrationDetails'
import { BuglyIntegration } from './BuglyIntegration'
import { GitLabSettings } from './GitLabSettings'
import { AzureDevOpsSettings } from './AzureDevOpsSettings'
import { TapdSettings } from './TapdSettings'
import './ecosystem.css'

export type IntegrationDirectoryPreferences = { query: string; category: 'all' | 'imports' | 'code' | 'collaboration'; filter: 'all' | 'bound' }
interface IntegrationProps {
  api: AssistantApi
  snapshot: Snapshot
  spaceId?: string | null
  openSkills?: () => void
  openLinear?: () => void
  openJira?: () => void
  slackDetail?: boolean
  openSlack?: () => void
  buglyDetail?: boolean
  openBugly?: () => void
  openBuglyTask?: (id: string, spaceId: string) => void
  tapdDetail?: boolean
  openTapd?: () => void
  openTapdExcel?: () => void
  azureDetail?: boolean
  openAzure?: () => void
  gitLabDetail?: GitLabKind
  openGitLab?: (kind: GitLabKind) => void
  backToDirectory?: () => void
  openSlackNotifications?: () => void
  openSlackIntake?: (spaceId: string) => void
  openSlackAgentTask?: (id: string, spaceId: string) => void
  openSlackAgentConversation?: (id: string) => void
  initialDirectoryPreferences?: IntegrationDirectoryPreferences
  onDirectoryPreferencesChange?: (value: IntegrationDirectoryPreferences) => void
  title?: string
}

function ConnectorDialog({ api, snapshot, spaceId, connector, close }: IntegrationProps & {
  connector: ConnectorDefinition; close: () => void
}) {
  const [setup, setSetup] = useState<ConnectorSetup>()
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [verified, setVerified] = useState(false)
  const allAgents = snapshot.agents.filter(agent => agent.authorization.permission === 'manage' && !agent.authorization.archived &&
    (!spaceId || agent.authorization.spaceId === spaceId) &&
    snapshot.workspace.spaces.some(space => space.id === agent.authorization.spaceId && !space.archived && space.role && space.role !== 'guest'))
  const bound = allAgents.filter(agent => agent.mcpConnections.some(item => item.name === connector.id))
  const available = allAgents.filter(agent => !bound.includes(agent) && agent.mcpInheritance !== 'parent' && agent.mcpInheritance !== 'unavailable' && agent.mcpConnections.length < 16)
  const [selected, setSelected] = useState('')
  const target = available.some(agent => agent.id === selected) ? selected : available[0]?.id ?? ''

  useEffect(() => {
    let current = true
    void api.connectorSetup(connector.id).then(value => {
      if (current) setSetup(value)
    }, error => {
      if (current) setError(formatError(error))
    })
    return () => { current = false }
  }, [api, connector.id, revision])

  async function run(action: () => Promise<void>, message: string) {
    if (pending) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(message)
    } catch (error) {
      setError(formatError(error))
    } finally {
      setPending(false)
    }
  }

  return <Modal title={connector.name + ' 连接器'} onClose={() => { if (!pending) close() }} className="ecosystem-dialog connector-dialog">
    <p>{connector.description} 此连接器在本机为新会话启用，只提供读取工具。</p>
    {connector.id === 'crewmesh-github' && <GitHubAccount api={api} snapshot={snapshot} />}
    <section className="connector-setup">
      <div className="ecosystem-section-header">
        <h3>授权</h3>
        {verified ? <span className="ecosystem-tag connector-ready"><CheckCircle2 size={13} />连接已验证</span> :
          <span className="ecosystem-tag">{setup ? setup.configured ? '令牌已配置 · 待验证' : '等待配置' : error ? '读取失败' : <LoadingSkeleton variant="inline" label="正在读取配置…" />}</span>}
      </div>
      <p>{connector.id === 'crewmesh-notion' ? '创建 Notion 内部集成并仅授予读取内容权限，将所需页面共享给该集成。在启动 CrewMesh 的环境中设置下方令牌变量，然后重新启动。' : '创建仅能读取所需仓库的 GitHub 令牌，在启动 CrewMesh 的环境中设置下方变量，再重新启动。'}</p>
      <div className="connector-token">
        <code>{setup?.tokenVariable ?? '—'}</code>
        <Button type="button" disabled={pending || !setup} className="icon-button" title="复制变量名" aria-label="复制变量名"
          onClick={() => { if (setup) void run(() => api.copyText(setup.tokenVariable), '已复制环境变量名。') }}><Clipboard size={15} /></Button>
      </div>
      <div className="team-inline">
        <Button type="button" className="secondary-button connector-check" disabled={pending || (setup ? !setup.configured : !error)} onClick={() => {
          if (!setup) {
            setError('')
            setRevision(value => value + 1)
            return
          }
          setVerified(false)
          void run(async () => { await api.checkConnector(connector.id); setVerified(true) }, connector.id === 'crewmesh-notion' ? 'Notion 搜索接口已响应；只会返回已共享的内容。' : 'GitHub MCP 已响应并提供工具。')
        }}><Plug size={15} />{setup || !error ? '检测连接' : '重新读取配置'}</Button>
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => {
          void api.openLink(connector.documentation).catch(error => setError(formatError(error)))
        }}>{connector.name} 配置文档<ArrowUpRight size={15} /></Button>
      </div>
    </section>
    <section className="connector-setup">
      <h3>绑定到 Agent</h3>
      {!!bound.length && <ul className="connector-bindings">{bound.map(agent => <li key={agent.id}>
        <span>{agent.name}{agent.mcpInheritance === 'parent' || agent.mcpInheritance === 'unavailable' ? ' · 继承自原 Agent' : ''}</span><Button type="button" className="secondary-button" disabled={pending || agent.mcpInheritance === 'parent' || agent.mcpInheritance === 'unavailable'}
          onClick={() => void run(() => api.setAgentConnector(agent.id, connector.id, false), `已解除与「${agent.name}」的绑定。`)}>解除绑定</Button>
      </li>)}</ul>}
      {!!available.length && <div className="team-inline connector-select">
        <label className="agent-field"><Select aria-label="选择要绑定的 Agent" value={target} disabled={pending}
          onChange={event => setSelected(event.target.value)}>{available.map(agent => <option key={agent.id} value={agent.id}>
          {agent.name} · {snapshot.workspace.spaces.find(space => space.id === agent.authorization.spaceId)?.name}
        </option>)}</Select></label>
        <Button type="button" className="agent-primary" disabled={pending || !setup?.configured || !target}
          onClick={() => void run(() => api.setAgentConnector(target, connector.id, true), `已保存绑定。此 Agent 的新会话将连接 ${connector.name}。`)}>绑定</Button>
      </div>}
      {!bound.length && !available.length && <p className="ecosystem-note">没有可绑定的 Agent。请先创建一个 Agent，或检查现有 Agent 的连接数量。</p>}
    </section>
    <Collapsible className="connector-examples"><CollapsibleTrigger><CircleHelp size={15} />使用示例</CollapsibleTrigger><CollapsibleContent>
      <ul>{connector.examples.map(example => <li key={example}>{example}</li>)}</ul>
    </CollapsibleContent></Collapsible>
    <p className={`connector-feedback ${error ? 'team-error' : 'ecosystem-success'}`} data-layout-hidden={!error && !notice || undefined}
      role={error ? 'alert' : 'status'} data-feedback={error ? 'error' : 'info'}>{error || notice}</p>
  </Modal>
}

export function IntegrationsPage({ api, snapshot, spaceId, openSkills, openLinear, openJira, slackDetail, openSlack, buglyDetail, openBugly, openBuglyTask, tapdDetail, openTapd, openTapdExcel, azureDetail, openAzure, gitLabDetail, openGitLab, backToDirectory, openSlackNotifications, openSlackIntake, openSlackAgentTask, openSlackAgentConversation, initialDirectoryPreferences, onDirectoryPreferencesChange, title }: IntegrationProps) {
  const [githubDetails, setGithubDetails] = useState(false)
  const [linearDetails, setLinearDetails] = useState(false)
  const [directory, setDirectory] = useState<IntegrationDirectoryPreferences>(() => initialDirectoryPreferences ?? {query:'',category:'all',filter:'all'})
  const {query: search, category: directoryCategory, filter} = directory
  const slackCard = useRef<HTMLButtonElement>(null)
  const buglyCard = useRef<HTMLButtonElement>(null)
  const tapdCard = useRef<HTMLButtonElement>(null)
  const lastTapdDetail = useRef(false)
  useEffect(() => { if (lastTapdDetail.current && !tapdDetail) tapdCard.current?.focus(); lastTapdDetail.current = !!tapdDetail }, [tapdDetail])
  const azureCard = useRef<HTMLButtonElement>(null)
  const lastAzureDetail = useRef(false)
  useEffect(() => { if (lastAzureDetail.current && !azureDetail) azureCard.current?.focus(); lastAzureDetail.current = !!azureDetail }, [azureDetail])
  const lastSlackDetail = useRef(false)
  const lastBuglyDetail = useRef(false)
  const gitLabCards = useRef<Partial<Record<GitLabKind, HTMLButtonElement | null>>>({})
  const lastGitLabDetail = useRef<GitLabKind>(undefined)
  useEffect(() => {
    if (lastSlackDetail.current && !slackDetail) slackCard.current?.focus()
    lastSlackDetail.current = !!slackDetail
  }, [slackDetail])
  useEffect(() => {
    if (lastBuglyDetail.current && !buglyDetail) buglyCard.current?.focus()
    lastBuglyDetail.current = !!buglyDetail
  }, [buglyDetail])
  useEffect(() => {
    if (lastGitLabDetail.current && !gitLabDetail) gitLabCards.current[lastGitLabDetail.current]?.focus()
    lastGitLabDetail.current = gitLabDetail
  }, [gitLabDetail])
  const [selected, setSelected] = useState<ConnectorDefinition>()
  function updateDirectory(next: IntegrationDirectoryPreferences) { setDirectory(next); onDirectoryPreferencesChange?.(next) }
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogCategory, setCatalogCategory] = useState('')
  const query = search.trim().toLocaleLowerCase()
  const spaceCatalog = !!spaceId && !!openSkills
  const counts = new Map(connectorCatalog.map(item => [item.id, snapshot.agents.filter(agent =>
    (!spaceId || agent.authorization.spaceId === spaceId) && agent.mcpConnections.some(connection => connection.name === item.id)).length]))
  const items = connectorCatalog.filter(item => ((!spaceCatalog && filter === 'all') || !!counts.get(item.id)) &&
    `${item.name} ${item.description} ${item.category}`.toLocaleLowerCase().includes(query))
  const categories = [...new Set(connectorCatalog.map(item => item.category))]
  const catalogItems = connectorCatalog.filter(item => (!catalogCategory || item.category === catalogCategory) &&
    `${item.name} ${item.description} ${item.category}`.toLocaleLowerCase().includes(catalogSearch.trim().toLocaleLowerCase()))
  const showLinear = !spaceId && !!openLinear && filter === 'all' && (directoryCategory === 'all' || directoryCategory === 'imports') && 'linear 一次性导入 任务 个人 api 密钥'.includes(query)
  const showJira = !spaceId && !!openJira && filter === 'all' && (directoryCategory === 'all' || directoryCategory === 'imports') && 'jira cloud 一次性导入 任务 api'.includes(query)
  const slackBound = !!snapshot.workspace.slackWorkspace?.workspace || snapshot.workspace.slackAgentBindings?.some(binding => binding.enabled) ||
    snapshot.workspace.taskWebhooks?.some(binding => binding.kind === 'slack' && binding.enabled)
  const slackLabel = slackBound ? '已连接' : openSlackIntake ? '工作区与任务' : '本机通知'
  const showSlack = !spaceId && !!openSlack && (filter === 'all' || slackBound) && (directoryCategory === 'all' || directoryCategory === 'collaboration') &&
    `slack ${slackLabel} webhook 通知 分拣 任务 工作区`.includes(query)
  const showBugly = !spaceId && !!openBugly && filter === 'all' && (directoryCategory === 'all' || directoryCategory === 'collaboration') &&
    'bugly 缺陷 提单 webhook 状态回写'.includes(query)
  const showTapd = !spaceId && !!openTapd && filter === 'all' && (directoryCategory === 'all' || directoryCategory === 'imports') && 'tapd 需求 缺陷 导入 同步'.includes(query)
  const showAzure = !spaceId && !!openAzure && filter === 'all' && (directoryCategory === 'all' || directoryCategory === 'code') && 'azure repos devops boards 代码 仓库 工作项'.includes(query)
  const gitLabItems = !spaceId && openGitLab && filter === 'all' && (directoryCategory === 'all' || directoryCategory === 'code')
    ? (Object.entries(gitLabLabels) as [GitLabKind, string][]).filter(([, label]) => `${label} 代码 仓库 合并请求 issue`.toLowerCase().includes(query)) : []
  const categorizedItems = items.filter(item => directoryCategory === 'all' || (directoryCategory === 'code' && item.category === '代码仓库') || (directoryCategory === 'collaboration' && item.category === '办公协作'))
  const heading = title ?? (spaceId ? '空间连接器' : '外部应用集成')
  if (slackDetail && backToDirectory) return <SlackIntegrationDetails api={api} snapshot={snapshot} back={backToDirectory} openNotifications={openSlackNotifications}
    openIntake={openSlackIntake} openTask={openSlackAgentTask} openConversation={openSlackAgentConversation} />
  if (buglyDetail && backToDirectory) return <BuglyIntegration api={api} snapshot={snapshot} back={backToDirectory} openTask={openBuglyTask} />
  if (tapdDetail && backToDirectory && openTapdExcel) return <TapdSettings api={api} snapshot={snapshot} back={backToDirectory} openExcel={openTapdExcel} />
  if (azureDetail && backToDirectory) return <AzureDevOpsSettings api={api} snapshot={snapshot} back={backToDirectory} />
  if (gitLabDetail && backToDirectory) return <GitLabSettings api={api} snapshot={snapshot} back={backToDirectory} kind={gitLabDetail} key={gitLabDetail} />
  if (linearDetails) return <section className="ecosystem-page" aria-label="Linear 集成">
    <Button type="button" variant="ghost" onClick={() => setLinearDetails(false)}>返回集成目录</Button>
    <header className="ecosystem-heading"><h1>Linear</h1><p>连接个人 API 密钥并一次性导入任务。</p></header>
    {snapshot.linearConnection && <LinearConnection api={api} connection={snapshot.linearConnection} />}
    {!snapshot.linearConnection && <p className="team-muted">当前客户端支持使用启动环境密钥。</p>}
    <section className="team-card team-form"><h2>导入 Linear 数据</h2><p>选择来源项目和目标空间，预览后导入。</p><Button type="button" variant="outline" onClick={openLinear}>前往导入</Button></section>
  </section>
  if (githubDetails) return <><GitHubTaskSettings key={`${snapshot.account.current?.id}:${snapshot.account.server}:${snapshot.workspace.organizationId}`} api={api} snapshot={snapshot} back={() => setGithubDetails(false)} openConnector={() => setSelected(connectorCatalog.find(item => item.id === 'crewmesh-github'))} />
    {selected && <ConnectorDialog key={selected.id} api={api} snapshot={snapshot} connector={selected} close={() => setSelected(undefined)} />}</>
  return <section className="ecosystem-page integration-directory" aria-label={heading}>
    <header className="ecosystem-heading"><h1>{heading}</h1>
      <p>{spaceId ? '为 Agent 添加在本机运行时使用的外部工具。' : '连接外部应用、导入任务或为 Agent 添加工具。'}</p>
    </header>
    {spaceId && openSkills && (
      <SegmentedToggle
        className="ecosystem-resource-tabs"
        ariaLabel="空间资源"
        value="integrations"
        onValueChange={next => { if (next === 'skills') openSkills() }}
        options={[
          { value: 'skills', label: '技能', icon: <BookOpen size={16} /> },
          { value: 'integrations', label: '连接器', icon: <Plug size={16} /> },
        ]}
      />
    )}
    <div className="ecosystem-toolbar">
      {spaceCatalog ? <Button type="button" className="agent-primary" onClick={() => { setCatalogSearch(''); setCatalogCategory(''); setCatalogOpen(true) }}><Plus size={16} />添加连接器</Button> : (
        <SegmentedToggle
          ariaLabel="连接器范围"
          value={filter}
          onValueChange={next => updateDirectory({ query: search, category: directoryCategory, filter: next })}
          options={[
            { value: 'all', label: '连接器目录', icon: <Plug size={16} /> },
            { value: 'bound', label: '已绑定到 Agent', icon: <Bot size={16} /> },
          ]}
        />
      )}
      <label className="ecosystem-search"><Search size={16} /><Input type="search" value={search} onChange={event => updateDirectory({query:event.target.value,category:directoryCategory,filter})}
        aria-label="搜索连接器" placeholder={spaceCatalog ? '搜索已绑定的连接器' : '搜索集成'} /></label>
    </div>
    {!spaceId && (
      <SegmentedToggle
        size="sm"
        className="integration-category-tabs"
        ariaLabel="集成分类"
        value={directoryCategory}
        onValueChange={next => updateDirectory({ query: search, category: next, filter })}
        options={[
          { value: 'all', label: '全部' },
          { value: 'imports', label: '任务导入' },
          { value: 'code', label: '代码仓库' },
          { value: 'collaboration', label: '协作工具' },
        ]}
      />
    )}
    {spaceCatalog ? <ConnectorCards items={items} counts={counts} select={setSelected} /> : <div className="integration-category-sections">
      {(showLinear || showJira || showTapd) && <section aria-label="任务导入"><h2>任务导入</h2><ConnectorCards items={[]} counts={counts} select={setSelected}>
      {showTapd && <Button ref={tapdCard} type="button" className="ecosystem-card" onClick={openTapd} aria-label="TAPD"><span className="ecosystem-icon integration-symbol" data-provider="tapd" aria-hidden="true"><FileText size={22} /></span><strong>TAPD</strong><span className="ecosystem-tag">导入与同步</span><p>绑定 TAPD 实例，导入需求和缺陷并配置同步。</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" /></Button>}
      {showLinear && <Button type="button" className="ecosystem-card" onClick={() => setLinearDetails(true)} aria-label="Linear 一次性导入">
        <IntegrationLogo name="linear" /><strong>Linear</strong><span className="ecosystem-tag">一次性导入</span>
        <p>使用本机配置的 Linear API 密钥预览并导入任务。</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" />
      </Button>}
      {showJira && <Button type="button" className="ecosystem-card" onClick={openJira} aria-label="Jira Cloud 一次性导入">
        <IntegrationLogo name="jira" /><strong>Jira Cloud</strong><span className="ecosystem-tag">一次性导入</span>
        <p>使用本机保存的凭据或启动环境配置预览并导入 Jira Cloud 任务。</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" />
      </Button>}
      </ConnectorCards></section>}
      {!!(showAzure || gitLabItems.length || categorizedItems.some(item => item.category === '代码仓库')) && <section aria-label="代码仓库"><h2>代码仓库</h2><ConnectorCards items={categorizedItems.filter(item => item.category === '代码仓库')} organization counts={counts} select={item => { if (!spaceId && item.id === 'crewmesh-github') setGithubDetails(true); else setSelected(item) }}>
        {showAzure && <Button ref={azureCard} type="button" className="ecosystem-card" aria-label="Azure Repos" onClick={openAzure}><IntegrationLogo name="azuredevops" /><strong>Azure Repos</strong><span className="ecosystem-tag">代码与任务</span><p>连接 Azure DevOps 代码库并同步 Azure Boards 工作项。</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" /></Button>}
        {gitLabItems.map(([kind, name]) => <Button key={kind} ref={element => { gitLabCards.current[kind] = element }} type="button" className="ecosystem-card" aria-label={name} onClick={() => openGitLab?.(kind)}>
          {kind === 'jihu' || kind === 'selfHosted' ? <IntegrationLogo name="gitlab" /> : kind === 'gitee' ? <IntegrationLogo name="gitee" />
            : <span className="ecosystem-icon integration-symbol" data-provider={kind} aria-hidden="true"><GitFork size={20} /></span>}<strong>{name}</strong><span className="ecosystem-tag">{snapshot.workspace.gitlab?.[kind]?.connection ? '已绑定' : '代码与任务'}</span>
          <p>{kind === 'jihu' ? '同步极狐项目的 Issue，并关联提交和合并请求。' : kind === 'selfHosted' ? '连接自部署 GitLab，双向同步 Issue 并配置回链。' : kind === 'gongfeng' ? '连接腾讯工蜂项目，同步 Issue 并关联合并请求和提交。' : `连接 ${name} 仓库，同步 Issue 并关联 Pull Request 和提交。`}</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" />
        </Button>)}
      </ConnectorCards></section>}
      {(showSlack || showBugly || categorizedItems.some(item => item.category !== '代码仓库')) && <section aria-label="协作工具"><h2>协作工具</h2><ConnectorCards items={categorizedItems.filter(item => item.category !== '代码仓库')} counts={counts} select={setSelected}>
      {showSlack && <Button ref={slackCard} type="button" className="ecosystem-card" aria-label="Slack 集成" onClick={openSlack}><IntegrationLogo name="slack" /><strong>Slack</strong><span className="ecosystem-tag">{slackLabel}</span>
        <p>{openSlackIntake ? '连接 Slack 工作区，配置任务助手及 Agent。' : '在 Slack 频道接收本机通知。'}</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" /></Button>}
      {showBugly && <Button ref={buglyCard} type="button" className="ecosystem-card" aria-label="Bugly 集成" onClick={openBugly}><span className="ecosystem-icon integration-symbol" data-provider="bugly" aria-hidden="true"><Bug size={22} /></span><strong>Bugly</strong><span className="ecosystem-tag">{snapshot.workspace.bugly?.enabled ? '已启用' : '缺陷管理'}</span>
        <p>从 Bugly 缺陷提单创建任务，可配置状态回写。</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" /></Button>}
      </ConnectorCards></section>}
    </div>}
    {!(spaceCatalog ? items : categorizedItems).length && !showLinear && !showJira && !showSlack && !showBugly && !gitLabItems.length && !showAzure && !showTapd && <div className="ecosystem-empty"><p>{search.trim() || directoryCategory !== 'all' ? '没有找到匹配的集成。' : '还没有已绑定的连接器。'}</p>
      {!spaceCatalog && filter === 'bound' && <Button type="button" className="secondary-button" onClick={() => updateDirectory({query:'',category:'all',filter:'all'})}>浏览连接器目录</Button>}
    </div>}
    {catalogOpen && <Modal title="添加连接器" onClose={() => setCatalogOpen(false)} className="ecosystem-dialog connector-catalog-dialog">
      <div className="ecosystem-toolbar">
        <SegmentedToggle
          size="sm"
          ariaLabel="连接器分类"
          value={catalogCategory}
          onValueChange={setCatalogCategory}
          options={[
            { value: '', label: '全部' },
            ...categories.map(category => ({ value: category, label: category })),
          ]}
        />
        <label className="ecosystem-search"><Search size={16} /><Input data-initial-focus type="search" aria-label="搜索连接器目录" placeholder="搜索连接器" value={catalogSearch}
          onChange={event => setCatalogSearch(event.target.value)} /></label>
      </div>
      <ConnectorCards items={catalogItems} counts={counts} select={setSelected} />
      {!catalogItems.length && <p className="team-muted">没有找到匹配的连接器。</p>}
    </Modal>}
    {selected && <ConnectorDialog key={selected.id} api={api} snapshot={snapshot} spaceId={spaceId} connector={selected} close={() => setSelected(undefined)} />}
  </section>
}

function IntegrationLogo({ name }: { name: 'azuredevops' | 'gitee' | 'github' | 'gitlab' | 'jira' | 'linear' | 'notion' | 'slack' }) {
  return <span className="ecosystem-icon integration-logo" data-logo={name} aria-hidden="true"><img src={`./integrations/${name}.svg`} alt="" /></span>
}

function ConnectorCards({ items, counts, select, children, organization = false }: { items: ConnectorDefinition[]; counts: ReadonlyMap<string, number>; select: (connector: ConnectorDefinition) => void; children?: ReactNode; organization?: boolean }) {
  return <div className="ecosystem-grid">
    {items.map(item => <Button key={item.id} type="button" className="ecosystem-card" onClick={() => select(item)}>
      <IntegrationLogo name={item.id === 'crewmesh-notion' ? 'notion' : 'github'} />
      <strong>{item.name}</strong><span className="ecosystem-tag">{organization && item.id === 'crewmesh-github' ? '任务同步 · MCP' : 'MCP · 只读'}</span>
      <p>{organization && item.id === 'crewmesh-github' ? '配置 GitHub 任务同步，或为 Agent 绑定只读仓库工具。' : item.description}</p><ArrowUpRight size={15} className="ecosystem-card-arrow" aria-hidden="true" />
      {!!counts.get(item.id) && <small className="ecosystem-note">已绑定 {counts.get(item.id)} 个 Agent</small>}
    </Button>)}
    {children}
  </div>
}
