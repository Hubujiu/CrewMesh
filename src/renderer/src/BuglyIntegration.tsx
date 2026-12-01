import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useState } from 'react'
import { ArrowLeft, Bug, Clipboard, Plus, RefreshCw, Unplug } from './ui-kit/icons'
import { buglyIssueStatuses } from '../../shared/bugly'
import type { BuglyBindingInput, BuglyCommand, BuglyIntegrationView, BuglyIssueStatus, BuglyMappings } from '../../shared/bugly'
import { defaultProjectConfig, taskPriorityOptions, taskStatusesForType } from '../../shared/project'
import type { TaskPriority, TaskStatus } from '../../shared/project'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import './BuglyIntegration.css'

type Binding = BuglyIntegrationView['bindings'][number]
type Confirmation = { kind: 'rotate' | 'disconnect' | 'clearCredentials' } | { kind: 'removeBinding'; binding: Binding }
const writebackStates = { queued: '待回写', sent: '已回写', failed: '回写失败', cancelled: '已取消' }
const noMappings: BuglyMappings = { statuses: [], priorities: [] }

type Props = { api: AssistantApi; snapshot: Snapshot; back: () => void; openTask?: (id: string, spaceId: string) => void }

export function BuglyIntegration({ api, snapshot, back, openTask }: Props) {
  const { workspace } = snapshot
  const integration = workspace.bugly
  const enabled = !!integration?.enabled
  const writable = !!integration?.publicUrlConfigured
  const adminSpaces = workspace.spaces.filter(space => space.role === 'admin' && !space.archived)
  const orgConfig = workspace.organizationTaskDefaults ?? defaultProjectConfig(workspace.organizationId ?? '')
  const configFor = (spaceId: string) => workspace.project?.configs.find(item => item.spaceId === spaceId) ?? defaultProjectConfig(spaceId)
  const [apiId, setApiId] = useState(integration?.apiId ?? '')
  const [apiKey, setApiKey] = useState('')
  const [editor, setEditor] = useState<{ binding?: Binding }>()
  const [mapping, setMapping] = useState<{ binding?: Binding }>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const open = (action: () => void) => { setError(''); setNotice(''); action() }

  async function run(action: () => Promise<void>, message: string) {
    if (pending) return
    setPending(true); setError(''); setNotice('')
    try { await action(); setNotice(message) }
    catch (error) { setError(formatError(error)) }
    finally { setPending(false) }
  }

  async function copyWebhook() {
    const { buglyWebhookUrl } = await api.workspaceCommand({ type: 'bugly.webhook', action: 'copy' })
    if (buglyWebhookUrl) await api.copyText(buglyWebhookUrl)
  }

  function confirm(action: Confirmation) {
    const command: BuglyCommand = action.kind === 'removeBinding' ? { type: 'bugly.removeBinding', id: action.binding.id }
      : action.kind === 'clearCredentials' ? { type: 'bugly.clearCredentials' } : { type: 'bugly.webhook', action: action.kind }
    const message = action.kind === 'removeBinding' ? '已移除绑定。' : action.kind === 'clearCredentials' ? '已清除公司级凭据。'
      : action.kind === 'disconnect' ? 'Bugly 已断开。' : '密钥已轮换，请复制新地址并更新 Bugly 配置。'
    void run(async () => {
      await api.workspaceCommand(command)
      if (action.kind === 'clearCredentials' || action.kind === 'disconnect') { setApiId(''); setApiKey('') }
      setConfirmation(undefined)
    }, message)
  }

  const modalOpen = !!(editor || mapping || confirmation)
  const unavailable = !snapshot.account.server ? '请连接团队服务后配置 Bugly。'
    : !integration ? '组织管理员可在支持 Bugly 的团队服务上配置集成。' : '团队服务需要配置 Bugly 公网 HTTPS 地址。'
  const receipts = integration?.receipts ?? []
  const writebacks = integration?.writebacks ?? []

  return <section className="bugly-page" aria-label="Bugly 集成">
    <Button type="button" variant="ghost" size="sm" className="bugly-back" onClick={back}><ArrowLeft size={15} aria-hidden="true" />外部应用集成</Button>
    <div className="bugly-content">
      <header className="bugly-heading"><div className="bugly-icon" aria-hidden="true"><Bug size={23} /></div>
        <div><h1>Bugly</h1><p>在 Bugly 提交缺陷工单后自动创建空间任务，可选配置状态回写。</p></div>
      </header>
      <div className="bugly-feedback">{!modalOpen && notice && <FeedbackNotice message={notice} />}{!modalOpen && error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}</div>
      <section className="bugly-section" aria-labelledby="bugly-hook-heading">
        <h2 id="bugly-hook-heading">1. Bugly 提单 Webhook</h2>
        <p>在 Bugly 控制台打开设置 → 产品配置 → 缺陷管理，创建项目并粘贴 Webhook 地址。</p>
        {!writable && <p data-feedback="warning">{unavailable}</p>}
        {enabled ? <div className="bugly-actions">
          <Button type="button" size="sm" variant="mono" disabled={!writable || pending} onClick={() => void run(copyWebhook, 'Webhook 地址已复制。')}><Clipboard size={14} aria-hidden="true" />复制 Webhook 地址</Button>
          <Button type="button" size="sm" variant="outline" disabled={!writable || pending} onClick={() => open(() => setConfirmation({ kind: 'rotate' }))}>轮换密钥</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!writable || pending} onClick={() => open(() => setConfirmation({ kind: 'disconnect' }))}><Unplug size={14} aria-hidden="true" />断开 Bugly</Button>
        </div> : <Button type="button" size="sm" variant="mono" disabled={!writable || pending} onClick={() => void run(async () => {
          await api.workspaceCommand({ type: 'bugly.webhook', action: 'enable' })
        }, 'Bugly 提单已启用。')}>启用 Bugly 提单</Button>}
      </section>
      <section className="bugly-section" aria-labelledby="bugly-bindings-heading">
        <h2 id="bugly-bindings-heading">2. 产品与绑定</h2>
        <p>将 Bugly 的产品和缺陷项目绑定到建单空间。可为每条绑定选择默认任务类型。</p>
        {enabled ? <div className="bugly-actions">
          <Button type="button" size="sm" variant="outline" disabled={!writable || pending || !adminSpaces.length} onClick={() => open(() => setEditor({}))}><Plus size={14} aria-hidden="true" />添加绑定</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!writable || pending} onClick={() => open(() => setMapping({}))}>组织默认映射</Button>
        </div> : <p data-feedback="warning">请先启用 Webhook。</p>}
        {integration?.bindings.length ? <div className="bugly-list" aria-label="产品绑定">
          {integration.bindings.map(binding => {
            const space = workspace.spaces.find(item => item.id === binding.spaceId)
            const type = binding.typeId && configFor(binding.spaceId).types.find(item => item.id === binding.typeId)
            const manage = writable && space?.role === 'admin' && !pending
            return <div className="bugly-binding" key={binding.id}>
              <div><strong>{binding.projectName}</strong><p>{binding.productId} · {space?.name} · {type ? type.name : '空间默认类型'}</p>
                <p>{binding.active ? integration.apiId && binding.hasProductKey ? '已配置状态回写' : '仅接收提单' : '绑定已停用'}</p></div>
              <div className="bugly-actions">
                <Button type="button" size="sm" variant="outline" disabled={!manage || !enabled || space?.archived} onClick={() => open(() => setEditor({ binding }))}>编辑</Button>
                <Button type="button" size="sm" variant="outline" disabled={!manage} onClick={() => open(() => setMapping({ binding }))}>映射</Button>
                <Button type="button" size="sm" variant="ghost" disabled={!manage} onClick={() => open(() => setConfirmation({ kind: 'removeBinding', binding }))}>移除</Button>
              </div>
            </div>
          })}
        </div> : <p className="bugly-empty">暂无绑定。</p>}
      </section>
      <section className="bugly-section" aria-labelledby="bugly-writeback-heading">
        <h2 id="bugly-writeback-heading">3. 状态回写（可选）</h2>
        <p>保存公司级凭据后，在产品绑定中填写 ProductKey，并设置要回写的任务状态。</p>
        <p>{integration?.apiId ? '公司级凭据已保存。' : '尚未保存出站凭据，当前为仅入站模式。'}</p>
        <p>凭据需向 Bugly 助手申请，回写使用 Bugly 国内专业版 OpenAPI。</p>
        <form className="bugly-form" onSubmit={event => {
          event.preventDefault()
          void run(async () => { await api.workspaceCommand({ type: 'bugly.saveCredentials', apiId, apiKey }); setApiKey('') }, '公司级凭据已保存。')
        }}>
          <div className="bugly-fields">
            <label>apiID<Input autoComplete="off" maxLength={128} value={apiId} disabled={!writable || pending} onChange={event => setApiId(event.target.value)} /></label>
            <label>apiKey<Input type="password" autoComplete="new-password" maxLength={512} value={apiKey} disabled={!writable || pending} onChange={event => setApiKey(event.target.value)} /></label>
          </div>
          <div className="bugly-actions">
            <Button type="submit" size="sm" variant="mono" disabled={!writable || pending || !apiId.trim() || !apiKey.trim()}>保存凭据</Button>
            {integration?.apiId && <Button type="button" size="sm" variant="ghost" disabled={!writable || pending} onClick={() => open(() => setConfirmation({ kind: 'clearCredentials' }))}>清除凭据</Button>}
          </div>
        </form>
      </section>
      <section className="bugly-section" aria-labelledby="bugly-history-heading">
        <h2 id="bugly-history-heading">最近提单与回写</h2>
        <h3>最近提单</h3>
        {receipts.length ? <Table aria-label="最近提单" wrapperProps={{ className: 'bugly-table' }}>
          <TableHeader><TableRow><TableHead>缺陷</TableHead><TableHead>任务</TableHead><TableHead>接收时间</TableHead></TableRow></TableHeader>
          <TableBody>{receipts.map(item => <TableRow key={item.taskId}><TableCell><strong>{item.issueKey}</strong><small>{item.productId}</small></TableCell>
            <TableCell>{item.taskKey && openTask ? <Button type="button" size="sm" variant="ghost" mode="link" onClick={() => openTask(item.taskId, item.spaceId)}>{item.taskKey}</Button> : item.taskKey ?? '不可打开'}</TableCell>
            <TableCell>{new Date(item.receivedAt).toLocaleString()}</TableCell></TableRow>)}</TableBody>
        </Table> : <p className="bugly-empty">还没有提单。</p>}
        <h3>最近回写</h3>
        {writebacks.length ? <Table aria-label="最近回写" wrapperProps={{ className: 'bugly-table' }}>
          <TableHeader><TableRow><TableHead>缺陷</TableHead><TableHead>Bugly 状态</TableHead><TableHead>结果</TableHead><TableHead>更新时间</TableHead></TableRow></TableHeader>
          <TableBody>{writebacks.map(item => <TableRow key={item.id}><TableCell>{item.issueKey}</TableCell><TableCell>{buglyIssueStatuses[item.issueStatus]}</TableCell>
            <TableCell><strong>{writebackStates[item.state]}</strong>{item.error && <span data-feedback="warning">{item.error}</span>}
              {item.canRetry && adminSpaces.some(space => space.id === item.spaceId) && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => void run(async () => {
                await api.workspaceCommand({ type: 'bugly.retryWriteback', id: item.id })
              }, '已加入回写队列。')}><RefreshCw size={13} aria-hidden="true" />重试</Button>}</TableCell>
            <TableCell>{new Date(item.updatedAt).toLocaleString()}</TableCell></TableRow>)}</TableBody>
        </Table> : <p className="bugly-empty">还没有状态回写。</p>}
      </section>
    </div>
    {editor && <BindingEditor binding={editor.binding} spaces={adminSpaces} configFor={configFor} pending={pending} error={error}
      close={() => { if (!pending) setEditor(undefined) }} save={input => void run(async () => { await api.workspaceCommand(input); setEditor(undefined) }, '产品绑定已保存。')} />}
    {mapping && <MappingEditor binding={mapping.binding} statuses={mapping.binding ? configFor(mapping.binding.spaceId).statuses : orgConfig.statuses}
      defaults={integration?.defaults ?? noMappings} levels={orgConfig.priorityLevels} pending={pending} error={error} close={() => { if (!pending) setMapping(undefined) }}
      save={mappings => void run(async () => { await api.workspaceCommand({ type: 'bugly.saveMappings', id: mapping.binding?.id, mappings }); setMapping(undefined) }, '映射已保存。')} />}
    {confirmation && <Modal title={{ rotate: '轮换 Bugly 密钥', disconnect: '断开 Bugly', clearCredentials: '清除出站凭据', removeBinding: '移除产品绑定' }[confirmation.kind]}
      onClose={() => { if (!pending) setConfirmation(undefined) }} className="bugly-dialog">
      <p>{confirmation.kind === 'rotate' ? '轮换后旧地址立即失效。用新地址更新 Bugly 项目的 Webhook 配置。'
        : confirmation.kind === 'disconnect' ? '断开会停止提单和回写，并清除公司级凭据和产品密钥。原任务和绑定记录会保留。'
          : confirmation.kind === 'removeBinding' ? `“${confirmation.binding.projectName}”将停止接收提单和回写，已创建的任务会保留。`
            : '清除后暂停状态回写，继续接收 Bugly 提单。'}</p>
      <DialogActions close={() => setConfirmation(undefined)} pending={pending} error={error} label="确认" destructive={confirmation.kind !== 'rotate'} confirm={() => confirm(confirmation)} />
    </Modal>}
  </section>
}

function BindingEditor({ binding, spaces, configFor, pending, error, close, save }: {
  binding?: Binding; spaces: Snapshot['workspace']['spaces']; configFor: (spaceId: string) => ReturnType<typeof defaultProjectConfig>
  pending: boolean; error: string; close: () => void; save: (input: Extract<BuglyCommand, { type: 'bugly.saveBinding' }>) => void
}) {
  const [input, setInput] = useState<BuglyBindingInput>(() => binding
    ? { productId: binding.productId, projectName: binding.projectName, spaceId: binding.spaceId, typeId: binding.typeId }
    : { productId: '', projectName: '', spaceId: spaces[0]?.id ?? '' })
  const [productKey, setProductKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const config = configFor(input.spaceId)
  const types = config.types.filter(type => type.enabled !== false && taskStatusesForType(config, type.id).length)
  return <Modal title={binding ? '编辑产品绑定' : '添加产品绑定'} className="bugly-dialog" onClose={close}>
    <form className="bugly-form" onSubmit={event => {
      event.preventDefault()
      save({ ...input, type: 'bugly.saveBinding', id: binding?.id, productId: input.productId.trim(), productKey: productKey.trim() || (clearKey ? null : undefined) })
    }}>
      <div className="bugly-fields">
        <label>ProductID<Input data-initial-focus autoComplete="off" maxLength={128} value={input.productId} disabled={pending} onChange={event => setInput({ ...input, productId: event.target.value })} /></label>
        <label>缺陷项目名称<Input autoComplete="off" maxLength={120} value={input.projectName} disabled={pending} onChange={event => setInput({ ...input, projectName: event.target.value })} /></label>
        <label>建单空间<Select aria-label="建单空间" value={input.spaceId} disabled={pending} onChange={event => setInput({ ...input, spaceId: event.target.value, typeId: undefined })}>
          {spaces.map(space => <option value={space.id} key={space.id}>{space.name}</option>)}
        </Select></label>
        <label>默认任务类型<Select aria-label="默认任务类型" value={input.typeId ?? ''} disabled={pending} onChange={event => setInput({ ...input, typeId: event.target.value || undefined })}>
          <option value="">使用空间默认</option>{types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
        </Select></label>
      </div>
      <label>ProductKey（回写用）<Input type="password" autoComplete="new-password" value={productKey} maxLength={512} disabled={pending}
        placeholder={clearKey ? '保存后清除已存密钥' : binding?.hasProductKey ? '已保存，留空保留' : '可选'} onChange={event => { setProductKey(event.target.value); setClearKey(false) }} /></label>
      {binding?.hasProductKey && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { setClearKey(!clearKey); setProductKey('') }}>{clearKey ? '保留已存密钥' : '清除产品密钥'}</Button>}
      <DialogActions pending={pending} error={error} close={close} label="保存绑定" disabled={!input.productId.trim() || !input.projectName.trim() || !input.spaceId} />
    </form>
  </Modal>
}

function MappingEditor({ binding, defaults, statuses, levels, pending, error, close, save }: {
  binding?: Binding; defaults: BuglyMappings; statuses: TaskStatus[]; levels?: 4 | 5; pending: boolean; error: string; close: () => void; save: (mappings: BuglyMappings) => void
}) {
  const initial = binding?.mappings ?? defaults
  const [selections, setSelections] = useState(() => new Map(initial.statuses.map(item => [item.statusId, item.issueStatus])))
  const [priorities, setPriorities] = useState(() => initial.priorities.map((item, id) => ({ ...item, id })))
  const [nextId, setNextId] = useState(priorities.length)
  const invalid = priorities.some(row => !row.source.trim()) || new Set(priorities.map(row => row.source.trim().toLowerCase())).size !== priorities.length
  return <Modal title={binding ? `${binding.projectName} · 映射` : '组织默认映射'} className="bugly-dialog" onClose={close}>
    <form className="bugly-form" onSubmit={event => {
      event.preventDefault()
      save({ statuses: statuses.flatMap(({ id: statusId }) => {
        const issueStatus = selections.get(statusId)
        return issueStatus ? [{ statusId, issueStatus }] : []
      }), priorities: priorities.map(({ source, priority }) => ({ source, priority })) })
    }}>
      <h3>状态回写</h3>
      <p>{binding ? '为这个产品覆盖指定状态的组织默认映射。' : '为使用组织状态且未设置对应产品映射的绑定提供默认值。'}</p>
      <div className="bugly-mappings">{statuses.map(status => {
        const fallback = binding && defaults.statuses.find(row => row.statusId === (status.organizationStatusId ?? status.id))
        return <label key={status.id}>{status.name}<Select aria-label={`${status.name}回写为`} value={selections.get(status.id) ?? ''} disabled={pending} onChange={event => {
          const value = event.target.value as BuglyIssueStatus | ''
          setSelections(current => { const updated = new Map(current); if (value) updated.set(status.id, value); else updated.delete(status.id); return updated })
        }}><option value="">{fallback ? `继承组织默认 · ${buglyIssueStatuses[fallback.issueStatus]}` : '不回写'}</option>
          {Object.entries(buglyIssueStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select></label>
      })}</div>
      <h3>优先级映射</h3>
      <p>输入 Bugly 缺陷模板发送的优先级值，并选择建单时采用的任务优先级。</p>
      {priorities.map(row => <div className="bugly-priority" key={row.id}>
        <Input aria-label="Bugly 优先级值" placeholder="如 urgent" value={row.source} maxLength={100} disabled={pending} onChange={event => setPriorities(current => current.map(item => row.id === item.id ? { ...item, source: event.target.value } : item))} />
        <Select aria-label="对应任务优先级" value={row.priority} disabled={pending} onChange={event => setPriorities(current => current.map(item => row.id === item.id ? { ...item, priority: event.target.value as TaskPriority } : item))}>
          {taskPriorityOptions(levels, row.priority).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </Select>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setPriorities(current => current.filter(item => item.id !== row.id))}>移除</Button>
      </div>)}
      <Button type="button" size="sm" variant="outline" disabled={pending || priorities.length >= 40} onClick={() => {
        setPriorities(current => [...current, { id: nextId, source: '', priority: 'none' }]); setNextId(nextId + 1)
      }}><Plus size={14} aria-hidden="true" />添加优先级映射</Button>
      <DialogActions pending={pending} error={error} close={close} label="保存映射" disabled={invalid} />
    </form>
  </Modal>
}

function DialogActions({ pending, error, close, label, disabled, confirm, destructive }: {
  pending: boolean; error: string; close: () => void; label: string; disabled?: boolean; confirm?: () => void; destructive?: boolean
}) {
  return <>{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    <div className="bugly-actions bugly-dialog-actions">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={close}>取消</Button>
      <Button type={confirm ? 'button' : 'submit'} size="sm" variant={destructive ? 'destructive' : 'mono'} disabled={pending || disabled} onClick={confirm}>{label}</Button>
    </div>
  </>
}
