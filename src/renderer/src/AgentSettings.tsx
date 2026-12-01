import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { SkillFilePreview } from './SkillFilePreview'
import { SkillAddMenu, SkillManualCreateDialog, SkillUrlImportDialog } from './SkillAdd'
import { Button, ButtonArrow } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Combobox } from './ui-kit/Combobox'
import { Select } from './ui-kit/Select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { BookOpen, Check, Folder, Laptop, Library, Link2, Plus, RefreshCw, Search, Upload, X } from './ui-kit/icons'
import { maxAgentSkills } from '../../shared/assistant'
import type { AgentSkill, McpConnection, RuntimeOptions, RuntimeWorkspace } from '../../shared/assistant'
import { findConnector } from '../../shared/ecosystem'
import type { SpaceSkillInput } from '../../shared/ecosystem'
import { Modal } from './Modal'
import { CopilotMachineSettingsDialog } from './CodexMachineSettings'
import { LocalRuntimeInventoryDialog } from './LocalRuntimeInventory'
import { localRuntime, switchRuntime } from './local-runtimes'
import type { LocalRuntimeId } from './local-runtimes'
import { useRuntimeAccessOptions } from './RuntimeControls'
import { useUiLanguage } from './ui-language'

function useRuntimeResource<T>(load: (workspace: RuntimeWorkspace) => Promise<T>, runtime: RuntimeOptions, snapshot: Snapshot) {
  const { runtimeId, workspaceMode, workspaceOverride } = runtime
  const [refresh, setRefresh] = useState(0)
  const key = JSON.stringify([runtimeId, workspaceMode, workspaceOverride ?? snapshot.runtime.workspace, refresh])
  const [result, setResult] = useState<{ key: string; value?: T; error?: string }>()
  useEffect(() => {
    let current = true
    void load({ runtimeId, workspaceMode, workspaceOverride }).then(value => {
      if (current) setResult({ key, value })
    }).catch(error => {
      if (current) setResult({ key, error: formatError(error) })
    })
    return () => { current = false }
  }, [key, load, runtimeId, workspaceMode, workspaceOverride])
  return {
    data: result?.key === key ? result.value : undefined,
    error: result?.key === key ? result.error : undefined,
    loading: result?.key !== key,
    reload: () => setRefresh(value => value + 1),
  }
}

export function ConnectionList({ connections, remove, toggle, busy, disabledNames }: {
  connections: McpConnection[]
  remove?: (name: string) => void
  toggle?: (name: string, enabled: boolean) => void
  busy?: boolean
  disabledNames?: string[]
}) {
  return <ul className="agent-resource-list">{connections.map(connection => {
    const name = findConnector(connection.name)?.name ?? connection.name
    const globallyEnabled = connection.enabled !== false
    const blocked = disabledNames?.includes(connection.name) === true
    return <li key={connection.name}>
      {toggle ? <Checkbox size="sm" className="agent-connection-checkbox" aria-label={`允许继承连接 ${connection.name}`}
        checked={globallyEnabled && !blocked} disabled={busy || !globallyEnabled}
        onCheckedChange={checked => toggle(connection.name, checked === true)} /> :
        <span className="connection-icon" data-transport={connection.transport} aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>}
      <strong title={connection.name}>{name}</strong>
      {connection.transport && <small className="connection-kind">{connection.transport === 'http' ? 'HTTP' : '本地进程'}</small>}
      {!globallyEnabled ? <small className="connection-state">{toggle ? 'Codex 已停用' : '已停用'}</small> :
        blocked && <small className="connection-state">此 Agent 已停用</small>}
      {remove && <Button type="button" className="icon-button" aria-label={`移除连接 ${connection.name}`} onClick={() => remove(connection.name)}><X size={15} /></Button>}
    </li>
  })}</ul>
}

export function AgentConnections({ api, runtime, snapshot, agent, connections, remove, inheritedFromAgent, openDirectory }: {
  api: AssistantApi; runtime: RuntimeOptions; snapshot: Snapshot; connections: McpConnection[]
  agent: Snapshot['agents'][number]
  remove?: (name: string) => void; inheritedFromAgent?: boolean; openDirectory?: () => void
}) {
  const load = useCallback((options: RuntimeWorkspace) => api.runtimeMcp({ ...options, agentId: agent.id }), [api, agent.id])
  const inherited = useRuntimeResource(load, runtime, snapshot)
  const visible = inherited.data?.filter(item => !connections.some(connection => connection.name === item.name))
  const canEdit = agent.authorization.permission === 'manage' && agent.authorization.canStart &&
    agent.runtime.runtimeId === 'codex' && runtime.runtimeId === 'codex'
  const [busy, setBusy] = useState(false)
  const [changeError, setChangeError] = useState('')
  async function change(name: string, enabled: boolean) {
    if (busy) return
    setBusy(true); setChangeError('')
    try { await api.setAgentCodexMcp(agent.id, name, enabled) }
    catch (error) { setChangeError(formatError(error)) }
    finally { setBusy(false) }
  }
  return <>
    {runtime.runtimeId === 'codex' && <><div className="agent-resource-heading">
      <Laptop size={16} /><h3>从 Codex 继承</h3>
      <Button type="button" className="icon-button" aria-label="刷新 Codex 连接" title="刷新" disabled={inherited.loading} onClick={inherited.reload}><RefreshCw size={15} /></Button>
    </div>
    {inherited.loading && <LoadingSkeleton label="正在读取本机连接…" />}
    {inherited.error && <p className="error" role="alert" data-feedback="error">{inherited.error}</p>}
    {visible?.length ? <>
      {canEdit && <p className="team-muted">勾选此 Agent 在本机下一轮运行可使用的连接。</p>}
      <ConnectionList connections={visible} toggle={canEdit ? change : undefined} busy={busy} disabledNames={agent.disabledCodexMcp} />
      {changeError && <p className="error" role="alert" data-feedback="error">{changeError}</p>}
    </> : visible && <p>Codex 暂无可显示的继承连接。</p>}</>}
    {runtime.runtimeId !== 'codex' && <p>当前 Agent 的连接器在 Codex Runtime 生效。</p>}
    {connections.length > 0 && <div className="agent-resource-group">
      <h3>{inheritedFromAgent ? '来自原 Agent 的连接' : '此 Agent 的连接'}</h3>
      <ConnectionList connections={connections} remove={remove} />
    </div>}
    {runtime.runtimeId === 'codex' && (openDirectory ? <Button type="button" variant="outline" onClick={openDirectory}><Plus size={15} />{inheritedFromAgent ? '查看连接器' : '添加连接'}</Button>
      : !inheritedFromAgent && <p>可在「设置 → 外部应用集成」为此 Agent 绑定连接器。</p>)}
  </>
}

function SkillPicker({ source, spaceId, api, runtime, snapshot, skills, close, add }: {
  source: 'runtime' | 'library'; spaceId: string
  api: AssistantApi; runtime: RuntimeOptions; snapshot: Snapshot; skills: AgentSkill[]; close: () => void; add: (items: AgentSkill[]) => void
}) {
  const load = useCallback((workspace: RuntimeWorkspace): Promise<AgentSkill[]> => source === 'library'
    ? api.listSpaceSkills(spaceId)
    : api.runtimeSkills(workspace), [api, source, spaceId])
  const available = useRuntimeResource(load, runtime, snapshot)
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const query = search.trim().toLowerCase()
  const choices = available.data?.filter(skill => !skills.some(item => item.path === skill.path)) ?? []
  const visible = choices.filter(skill => `${skill.name} ${skill.description ?? ''}`.toLowerCase().includes(query))
  const selected = choices.filter(skill => picked.includes(skill.path))
  const capacity = maxAgentSkills - skills.length
  const visiblePaths = visible.map(skill => skill.path)
  const allVisibleSelected = visiblePaths.length > 0 && visiblePaths.every(path => picked.includes(path))
  const partiallySelected = !allVisibleSelected && visiblePaths.some(path => picked.includes(path))
  const selectAll = [...new Set([...picked, ...visiblePaths])]

  return <Modal title={source === 'library' ? '从空间技能库添加' : '从 Runtime 导入技能'} onClose={close} className="runtime-skill-dialog">
    <label className="agent-search">
      <Search size={15} /><Input data-initial-focus type="search" aria-label="搜索技能" placeholder="搜索技能" value={search}
        onChange={event => setSearch(event.target.value)} />
    </label>
    {!!visible.length && <label className="runtime-skill-select-all">
      <Checkbox checked={allVisibleSelected || (partiallySelected && 'indeterminate')} disabled={!allVisibleSelected && selectAll.length > capacity}
        onCheckedChange={checked => setPicked(checked === true ? selectAll : picked.filter(path => !visiblePaths.includes(path)))} />
      全选当前结果（{visible.length}）
    </label>}
    <div className="runtime-skill-options">
      {available.loading && <LoadingSkeleton label="正在读取技能…" />}
      {available.error && <div role="alert" data-feedback="error"><p>{available.error}</p><Button type="button" className="secondary-button" onClick={available.reload}>重试</Button></div>}
      {available.data && !visible.length && <p>{choices.length ? '没有匹配的技能。' : source === 'library'
        ? '没有可添加的技能。可在空间技能库创建，或从市场安装。'
        : '当前工作目录没有可导入的技能。'}</p>}
      {visible.map(skill => {
        const checked = picked.includes(skill.path)
        return <label className="runtime-skill-option" key={skill.path} title={skill.path}>
          <Checkbox aria-label={`选择技能 ${skill.name}`} checked={checked} disabled={!checked && selected.length >= capacity}
            onCheckedChange={value => setPicked(items => value === true ? [...items.filter(path => path !== skill.path), skill.path] : items.filter(path => path !== skill.path))} />
          <span><strong>{skill.name}</strong>{skill.description && <small>{skill.description}</small>}</span>
        </label>
      })}
    </div>
    <footer className="agent-dialog-actions">
      <span>{selected.length ? `已选 ${selected.length} 项` : ''}</span>
      <Button type="button" className="secondary-button" onClick={close}>取消</Button>
      <Button type="button" className="agent-primary" disabled={!selected.length || available.loading} onClick={() => add(selected)}>添加技能</Button>
    </footer>
  </Modal>
}

function ArchiveSkillDialog({ api, spaceId, close, add }: { api: AssistantApi; spaceId: string; close: () => void; add: (items: AgentSkill[]) => void }) {
  const filePicker = useRef<HTMLInputElement>(null)
  const [input, setInput] = useState<SpaceSkillInput>()
  const [fileName, setFileName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setFileName(file.name)
    setInput(undefined)
    setPending(true)
    setError('')
    try {
      if (!file.name.toLowerCase().endsWith('.zip') || !file.size || file.size > 1024 * 1024) throw new Error('请选择 1 MB 以内的 ZIP 文件。')
      setInput(await api.parseSkillArchive(new Uint8Array(await file.arrayBuffer())))
    } catch (failure) { setError(formatError(failure)) } finally { setPending(false) }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (!input || pending) return
    setPending(true)
    setError('')
    try { add([await api.saveSpaceSkill(spaceId, input)]); close() }
    catch (failure) { setError(formatError(failure)) } finally { setPending(false) }
  }
  return <Modal title="从 ZIP 导入技能" onClose={() => { if (!pending) close() }} className="runtime-skill-dialog skill-url-dialog">
    <form className="skill-url-form" onSubmit={save}><div className="agent-fields skill-url-body">
      <div className="agent-field">
        <div className="team-inline"><Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={() => filePicker.current?.click()}>
          <Upload size={15} />选择技能 ZIP
        </Button><span className="team-muted">{fileName || '最大 1 MB'}</span></div>
        <input ref={filePicker} type="file" hidden accept=".zip,application/zip" disabled={pending} onChange={choose} />
      </div>
      {input && <><label className="agent-field">名称<Input required maxLength={80} value={input.name} onChange={event => setInput({ ...input, name: event.target.value })} /></label>
        <label className="agent-field">简介<Input maxLength={240} value={input.description} onChange={event => setInput({ ...input, description: event.target.value })} /></label>
        <SkillFilePreview body={input.body} files={input.supportFiles} disabled={pending} onBodyChange={body => setInput({ ...input, body })} />
        <p>保存到此电脑的空间技能库后，仍需保存 Agent 配置。支持文件仅保存，不会自动执行。</p></>}
      {error && <p role="alert" className="error" data-feedback="error">{error}</p>}
      </div><footer className="agent-dialog-actions skill-url-footer"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>取消</Button><Button type="submit" className="agent-primary" disabled={pending || !input?.name.trim() || !input.body.trim()}>保存并添加</Button></footer>
    </form>
  </Modal>
}

export function AgentSkills({ api, runtime, snapshot, skills, spaceId, add, chooseFile, remove }: {
  api: AssistantApi; runtime: RuntimeOptions; snapshot: Snapshot; skills: AgentSkill[]
  spaceId: string
  add: (items: AgentSkill[]) => void; chooseFile: () => void; remove: (path: string) => void
}) {
  const [picker, setPicker] = useState<'runtime' | 'library' | null>(null)
  const [archive, setArchive] = useState(false)
  const [urlImport, setUrlImport] = useState(false)
  const [manual, setManual] = useState(false)
  const space = snapshot.workspace.spaces.find(item => item.id === spaceId)
  const canImport = !!space && !space.archived && !!space.role && space.role !== 'guest'
  return <>
    {skills.length ? <ul className="agent-resource-list">{skills.map(skill => (
      <li key={skill.path}>
        <span className="skill-resource-icon"><BookOpen size={16} /></span>
        <span className="skill-resource-name" title={skill.path}>
          <strong>{skill.name}</strong><small>{skill.description || (skill.source === 'runtime' ? '来自 Codex' : '本地文件')}</small>
        </span>
        <Button type="button" className="icon-button" aria-label={`移除技能 ${skill.name}`} onClick={() => remove(skill.path)}><X size={15} /></Button>
      </li>
    ))}</ul> : <p>还没有为此 Agent 添加技能。</p>}
    <SkillAddMenu disabled={skills.length >= maxAgentSkills} options={[
      { id: 'library', label: '从空间技能库添加', description: '选择此电脑上空间技能库的已有技能', icon: <Library size={17} />, action: () => setPicker('library'), transfersFocus: true },
      ...(canImport ? [{ id: 'manual', label: '手动创建', description: '编写 SKILL.md 并添加到空间技能库', icon: <Plus size={17} />, action: () => setManual(true), transfersFocus: true }] : []),
      { id: 'file', label: '添加本地文件', description: '选择此电脑上的技能文件', icon: <Upload size={17} />, action: chooseFile },
      ...(canImport ? [{ id: 'archive', label: '从 ZIP 导入', description: '预览并保存 SKILL.md 到空间技能库', icon: <Upload size={17} />, action: () => setArchive(true), transfersFocus: true },
        { id: 'url', label: '通过 URL 导入', description: '预览 Skills.sh 技能后保存', icon: <Link2 size={17} />, action: () => setUrlImport(true), transfersFocus: true }] : []),
      ...(runtime.runtimeId !== 'codex' ? [] : [{ id: 'runtime', label: '从 Runtime 导入', description: '选择本机 Codex 已有的技能路径', icon: <Laptop size={17} />, action: () => setPicker('runtime'), transfersFocus: true }]),
    ]} />
    {urlImport && <SkillUrlImportDialog api={api} spaceId={spaceId} agentDraft close={() => setUrlImport(false)} saved={skill => { add([skill]); setUrlImport(false) }} />}
    {manual && <SkillManualCreateDialog api={api} spaceId={spaceId} close={() => setManual(false)} saved={skill => { add([skill]); setManual(false) }} />}
    {archive && <ArchiveSkillDialog api={api} spaceId={spaceId} close={() => setArchive(false)} add={add} />}
    {picker && <SkillPicker source={picker} spaceId={spaceId} api={api} runtime={runtime} snapshot={snapshot} skills={skills} close={() => setPicker(null)}
      add={items => { add(items); setPicker(null) }} />}
  </>
}

export function AgentRuntimeSettings({ api, snapshot, runtime, change, agentId, modelInheritance, modelPendingRestore, changeModelInheritance, source, agent, changeMachine, machinePending, changeRuntimeTargetInheritance }: {
  api: AssistantApi; snapshot: Snapshot; runtime: RuntimeOptions; change: (next: RuntimeOptions) => void; agentId?: string; modelInheritance?: boolean; modelPendingRestore?: boolean; changeModelInheritance?: (inherited: boolean) => void; source?: string; agent?: Snapshot['agents'][number]; changeMachine?: (machineId: string | null) => void; machinePending?: boolean
  changeRuntimeTargetInheritance?: (inherit: boolean) => void
}) {
  const { t } = useUiLanguage()
  const loadCatalog = useCallback((workspace: RuntimeWorkspace) => api.runtimeCatalog({ ...workspace, agentId }), [api, agentId])
  const catalog = useRuntimeResource(loadCatalog, runtime, snapshot)
  const defaultModel = catalog.data?.settings.model ?? catalog.data?.models.find(model => model.default)?.id
  const models = (catalog.data?.models ?? []).map(model => ({ value: model.id, label: model.label, description: model.label !== model.id ? model.id : undefined }))
  const currentModel = runtime.modelId && !models.some(model => model.value === runtime.modelId) ? runtime.modelId : undefined
  const copilot = runtime.runtimeId === 'copilot'
  const currentRuntime = localRuntime(snapshot, runtime.runtimeId)
  const status = currentRuntime.status?.state ?? 'unknown'
  const runtimeLabel = currentRuntime.name
  const [copilotSettingsOpen, setCopilotSettingsOpen] = useState(false)
  const [directory, setDirectory] = useState<LocalRuntimeId | '' | null>(null)
  const movingFocus = useRef(false)
  const remote = agent?.authorization.remoteMachine
  const binding = agent?.authorization.machineBinding
  const unbound = binding === 'unbound'
  const inherited = agent?.authorization.runtimeTargetInherited === true
  const sourceLabel = `继承自 ${source ?? '原 Agent'}`
  const targetName = remote?.name ?? (binding === 'remote' ? '远程机器' : unbound ? (inherited ? '继承目标不可用' : '未绑定机器') : `${snapshot.runtime.machine}（本机）`)
  const ownMachines = (snapshot.workspace.machines ?? []).filter(machine => machine.ownerId === snapshot.account.current?.id && !machine.outsideAllowedOrganization)
  const machineStatus = (machine: typeof ownMachines[number]) => ({ online: machine.acceptsRuns ? '在线 · 可接收运行' : '在线 · 未启用远程运行', offline: '离线', disconnected: '已断开' })[machine.status]
  const currentMachine = ownMachines.find(machine => machine.id === remote?.id)
  const targetStatus = binding === 'remote' ? (currentMachine ? machineStatus(currentMachine) : '不可用') : unbound ? '未绑定' : status === 'ready' ? '已连接' : status === 'checking' ? '正在检测' : '待连接'
  const targetDot = binding === 'remote' ? (remote?.available ? 'ready' : '') : unbound ? '' : status
  const modelError = catalog.error ?? catalog.data?.modelError
  const localBound = binding !== 'remote' && !unbound
  const approvalLabel = t('默认审批模式', 'Default approval mode')
  const accessOptions = useRuntimeAccessOptions(snapshot.workspace, runtime.runtimeId, localBound ? catalog.data?.settings : undefined)
  const selectedApproval = accessOptions.find(mode => mode.id === runtime.access)?.label ?? t('当前模式不可用', 'Saved mode unavailable')
  function openDirectory(id: LocalRuntimeId | '') { movingFocus.current = true; setDirectory(id) }
  return <div className="agent-runtime-card">
      <div className="agent-setting-row"><span>Runtime{inherited && <small className="agent-runtime-source" title={sourceLabel} aria-label={sourceLabel}>继承</small>}</span><DropdownMenu modal={false} onOpenChange={open => {
        if (!open || inherited) return
        if (!snapshot.copilot) void api.checkCopilot().catch(() => {})
        if (!snapshot.additionalRuntimes?.pi) void api.checkAdditionalRuntime?.('pi').catch(() => {})
        if (!snapshot.additionalRuntimes?.antigravity) void api.checkAdditionalRuntime?.('antigravity').catch(() => {})
      }}>
        <DropdownMenuTrigger asChild><Button type="button" className="agent-runtime-target agent-runtime-trigger" aria-label="选择 Runtime 机器"
          aria-description={`${targetName}，${targetStatus}`} disabled={machinePending}><Laptop size={16} /><strong>{runtimeLabel}</strong><small title={targetName}>{targetName}</small><span className={`status-dot ${targetDot}`} aria-hidden="true" /><ButtonArrow size={14} aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="agent-runtime-menu" aria-label="选择 Runtime" onCloseAutoFocus={event => {
          if (movingFocus.current) { event.preventDefault(); movingFocus.current = false }
        }}>
          {inherited && <DropdownMenuLabel>{sourceLabel}<br />{targetName} · {targetStatus}</DropdownMenuLabel>}
          {changeRuntimeTargetInheritance && <>
            <DropdownMenuItem onSelect={() => changeRuntimeTargetInheritance(!inherited)}>
              {inherited ? '自定义 Runtime 与机器' : '跟随原 Agent 的 Runtime 与机器'}
            </DropdownMenuItem>
            {!inherited && <DropdownMenuSeparator />}
          </>}
          {!inherited && <>
          <DropdownMenuLabel>{snapshot.runtime.machine}（本机）</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={localBound ? runtime.runtimeId : undefined} onValueChange={value => {
            if (!localBound || (value !== 'codex' && value !== 'copilot' && value !== 'pi') || value === runtime.runtimeId) return
            changeModelInheritance?.(false)
            change(switchRuntime(runtime, value))
          }}>
            {(['codex', 'copilot', 'pi'] as const).map(id => {
              const entry = localRuntime(snapshot, id)
              return <DropdownMenuRadioItem key={id} value={id} textValue={entry.name} aria-label={entry.name}
                disabled={!localBound && (id !== 'codex' || !changeMachine)} onSelect={() => { if (!localBound && id === 'codex') changeMachine?.(null) }}>
                <Laptop size={15} aria-hidden="true" /><span>{entry.name}{!localBound && id !== 'codex' ? <span data-feedback="warning">先选择本机</span> : <small>{entry.label}</small>}</span>
              </DropdownMenuRadioItem>
            })}
          </DropdownMenuRadioGroup>
          <DropdownMenuItem textValue="Antigravity" aria-label="Antigravity 安装与配置" onSelect={() => openDirectory('antigravity')}>
            <Laptop size={15} aria-hidden="true" /><span>Antigravity<small>{snapshot.additionalRuntimes?.antigravity?.executable ? '已安装 · 技能可导入' : '安装与配置'}</small></span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openDirectory('')}>更多 Runtime</DropdownMenuItem>
           {changeMachine && (ownMachines.length > 0 || remote) && <><DropdownMenuSeparator /><DropdownMenuLabel>配对机器 · {snapshot.workspace.supportsCrewExecutions ? runtimeLabel : 'Codex'}</DropdownMenuLabel>
            {ownMachines.map(machine => <DropdownMenuItem key={machine.id} disabled={machine.status === 'disconnected' || (!snapshot.workspace.supportsCrewExecutions && (runtime.runtimeId !== 'codex' || agent?.runtime.runtimeId !== 'codex'))}
              onSelect={() => { if (remote?.id !== machine.id) changeMachine(machine.id) }}><Laptop size={15} aria-hidden="true" /><span>{machine.name}<small>{machineStatus(machine)}</small></span>{remote?.id === machine.id && <Check size={15} />}</DropdownMenuItem>)}
            {remote && !currentMachine && <DropdownMenuItem disabled><span>{remote.name}<span data-feedback="warning">不可用</span></span></DropdownMenuItem>}
          </>}
          </>}
        </DropdownMenuContent>
      </DropdownMenu></div>
      {copilot && binding !== 'remote' && <div className="agent-setting-row">
        <span>本机配置</span><Button type="button" variant="outline" onClick={() => setCopilotSettingsOpen(true)}>查看 Copilot 设置</Button>
      </div>}
      {copilot && copilotSettingsOpen && <CopilotMachineSettingsDialog api={api} snapshot={snapshot}
        close={() => { setCopilotSettingsOpen(false); catalog.reload() }} />}
      {runtime.runtimeId === 'pi' && localBound && <div className="agent-setting-row"><span>本机配置</span><Button type="button" variant="outline" onClick={() => setDirectory('pi')}>查看 Pi 设置</Button></div>}
      {directory !== null && <LocalRuntimeInventoryDialog api={api} snapshot={snapshot} initialRuntime={directory || undefined} close={() => { setDirectory(null); catalog.reload() }} />}
      {changeModelInheritance && <div className="team-inline"><span>{modelInheritance ? `默认模型继承自 ${source ?? '原 Agent'}` : '默认模型使用分身设置'}</span><Button type="button" className="secondary-button" onClick={() => changeModelInheritance(!modelInheritance)}>{modelInheritance ? '自定义模型' : '恢复继承'}</Button></div>}
      <div className="agent-setting-row"><span>默认模型{modelInheritance && ' · 继承'}</span>
        {modelPendingRestore ? <span>保存后跟随原 Agent</span> : <Combobox label="默认模型" className="agent-model-picker" value={runtime.modelId ?? ''}
          searchPlaceholder="筛选模型" emptyText="没有匹配的模型"
          groups={[{ options: [{ value: '', label: '默认', description: defaultModel }, ...(currentModel ? [{ value: currentModel, label: currentModel }] : [])] },
            ...(models.length ? [{ label: `来自 ${runtimeLabel} CLI`, options: models }] : [])]}
          onValueChange={modelId => { changeModelInheritance?.(false); change({ ...runtime, modelId: modelId || undefined }) }}
          footer={() => <Button type="button" variant="ghost" size="sm" disabled={catalog.loading} onClick={catalog.reload}><RefreshCw size={14} aria-hidden="true" />刷新模型列表</Button>} />}
      </div>
      {catalog.loading && <LoadingSkeleton label="正在读取本机模型…" />}
      {modelError && <div className="agent-inline-feedback" role="alert" data-feedback="error"><p>暂时无法读取本机模型。</p><Button type="button" className="secondary-button" title={modelError} onClick={catalog.reload}>重试</Button></div>}
      <div className="agent-setting-row">
        <span>{approvalLabel}</span>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="agent-approval-trigger" aria-label={approvalLabel}
              aria-description={selectedApproval} disabled={machinePending}>
              <span>{selectedApproval}</span><ButtonArrow size={14} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="runtime-selection-menu" aria-label={approvalLabel}>
            <DropdownMenuRadioGroup value={runtime.access} onValueChange={value => {
              const mode = accessOptions.find(item => item.id === value)
              if (mode && mode.id !== runtime.access) change({ ...runtime, access: mode.id })
            }}>
              {accessOptions.map(mode => {
                const detail = mode.id === 'runtime' && !localBound
                  ? t('使用实际执行机器上的 Runtime 权限配置。', 'Use the Runtime permissions on the machine that runs this Agent.')
                  : mode.detail
                return <DropdownMenuRadioItem key={mode.id} value={mode.id} textValue={mode.label} aria-label={mode.label} aria-description={detail}>
                  <span>{mode.label}<small>{detail}</small></span>
                </DropdownMenuRadioItem>
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {runtime.runtimeId === 'codex' && snapshot.workspace.supportsCodexCollaborationMode && <label className="agent-setting-row agent-field"><span>默认协作模式</span>
        <Select aria-label="默认协作模式" value={runtime.collaborationMode ?? ''} onChange={event => change({ ...runtime, collaborationMode: (event.target.value || undefined) as RuntimeOptions['collaborationMode'] })}>
          <option value="">跟随 Runtime</option><option value="default">默认</option><option value="plan">计划模式</option>
        </Select>
      </label>}
    </div>
}

export function AgentWorkspaceSettings({ runtime, runtimeWorkspace, change, chooseWorkspace, locked }: {
  runtime: RuntimeOptions; runtimeWorkspace: string | null; change: (next: RuntimeOptions) => void; chooseWorkspace: () => void; locked: boolean
}) {
  const workspaceMode = runtime.workspaceOverride ? 'manual' : 'temporary'
  const cwd = workspaceMode === 'manual' ? runtime.workspaceOverride : runtime.workspaceMode ? null : runtimeWorkspace
  return <>
    <fieldset className="agent-runtime-directory" disabled={locked}>
      <label className="agent-setting-row agent-field"><span>默认工作目录</span>
        <Select aria-label="默认工作目录" value={workspaceMode} onChange={event => {
          const mode = event.target.value
          if (mode === 'manual') chooseWorkspace()
          else change({ ...runtime, workspaceOverride: undefined, workspaceMode: 'temporary' })
        }}>
          <option value="temporary">使用临时目录</option>
          <option value="manual">指定目录</option>
        </Select>
      </label>
      <div className="agent-workspace-detail">
        <p title={cwd ?? undefined}>{cwd || '每次开启新对话时创建独立的临时目录。'}</p>
        {workspaceMode === 'manual' && <Button type="button" className="secondary-button" onClick={chooseWorkspace}><Folder size={14} />更改目录</Button>}
      </div>
    </fieldset>
    {locked && <p>工作目录继承自原 Agent。可在「Git 仓库与设置」中改为自定义。</p>}
  </>
}
