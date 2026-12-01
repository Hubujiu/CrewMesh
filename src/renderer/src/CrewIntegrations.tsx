import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Turn } from '../../shared/assistant'
import type { CrewArguments, CrewConnectionKind, CrewConnectionSecret, CrewConnectionView, CrewMcpGrant, CrewRepositoryBinding, CrewToolApproval, ManagedCrewView } from '../../shared/crew-integrations'
import { Modal } from './Modal'
import { TeamError } from './TeamPage'
import { Button } from './ui-kit/Button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { useWorkspaceAction } from './workspace-ui'
import './crew-integrations.css'

const field = (data: FormData, key: string) => String(data.get(key) ?? '').trim()

function ConnectionEditor({ api, vault, connection, close }: {
  api: AssistantApi; vault: ManagedCrewView; connection?: CrewConnectionView; close: () => void
}) {
  const [kind, setKind] = useState<CrewConnectionKind>(connection?.kind ?? 'mcp')
  const [auth, setAuth] = useState(connection ? 'keep' : vault.vaultEnabled ? 'bearer' : 'none')
  const [removing, setRemoving] = useState(false)
  const { error, pending, run } = useWorkspaceAction()
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const common = { id: connection?.id, name: field(data, 'name'), url: field(data, 'url') }
    void run(async () => {
      if (auth === 'oauth' && kind === 'mcp') {
        const result = await api.workspaceCommand({ type: 'crew.connection.oauth', ...common, oauth: {
          authorizationUrl: field(data, 'authorizationUrl'), tokenUrl: field(data, 'tokenUrl'), clientId: field(data, 'clientId'),
          clientSecret: field(data, 'clientSecret') || undefined, scope: field(data, 'scope') || undefined,
        } })
        if (!result.crewAuthorizationUrl) throw new Error('团队服务没有返回授权链接。')
        await api.openLink(result.crewAuthorizationUrl)
      } else {
        const token = field(data, 'token')
        const secret: CrewConnectionSecret | undefined = auth === 'keep' ? undefined : auth === 'basic' ? { type: 'basic', username: field(data, 'username'), token }
          : auth === 'bearer' ? { type: 'bearer', token } : { type: 'none' }
        await api.workspaceCommand({ type: 'crew.connection.save', ...common, kind, secret })
      }
      close()
    })
  }
  return <Modal title={connection ? '编辑个人连接' : '添加个人连接'} onClose={close}>
    <form className="team-form" onSubmit={save}>
      <label>名称<Input name="name" required maxLength={80} defaultValue={connection?.name} /></label>
      <label>连接类型<Select value={kind} disabled={!!connection} onChange={event => {
        setKind(event.target.value === 'git' ? 'git' : 'mcp')
        if (auth === 'oauth') setAuth('none')
      }}><option value="mcp">MCP</option><option value="git">Git</option></Select></label>
      <label>{kind === 'git' ? 'Git 远端地址' : 'MCP 服务地址'}<Input name="url" type="url" required defaultValue={connection?.url} maxLength={2048} readOnly={auth === 'keep'} /></label>
      <label>认证方式<Select value={auth} onChange={event => setAuth(event.target.value)}>
        {connection && <option value="keep">保留现有凭据</option>}
        <option value="none">公开连接</option>
        {vault.vaultEnabled && <option value="bearer">Bearer Token</option>}
        {vault.vaultEnabled && <option value="basic">用户名及 Token</option>}
        {vault.oauthEnabled && kind === 'mcp' && <option value="oauth">OAuth</option>}
      </Select></label>
      {auth === 'basic' && <label>用户名<Input name="username" required maxLength={160} /></label>}
      {(auth === 'basic' || auth === 'bearer') && <label>访问令牌<Input name="token" type="password" autoComplete="new-password" required /></label>}
      {auth === 'oauth' && <>
        <label>授权端点<Input name="authorizationUrl" type="url" required /></label>
        <label>令牌端点<Input name="tokenUrl" type="url" required /></label>
        <label>OAuth Client ID<Input name="clientId" required /></label>
        <label>OAuth Client Secret<Input name="clientSecret" type="password" autoComplete="new-password" /></label>
        <label>OAuth Scope<Input name="scope" /></label>
      </>}
      {removing && <p role="alert" data-feedback="error">撤销连接会终止使用它的小队运行。相关小队授权也会移除。</p>}
      <TeamError error={error} />
      <div className="ops-actions">
        <Button type="submit" disabled={pending || removing}>{auth === 'oauth' ? '前往授权' : '保存连接'}</Button>
        {!removing && connection && <Button type="button" variant="outline" disabled={pending} onClick={() => setRemoving(true)}>撤销连接</Button>}
        {removing && connection && <Button type="button" variant="destructive" disabled={pending} onClick={() => void run(async () => {
          await api.workspaceCommand({ type: 'crew.connection.remove', id: connection.id })
          close()
        })}>确认撤销</Button>}
      </div>
    </form>
  </Modal>
}

export function CrewIntegrations({ api, vault, crewId }: { api: AssistantApi; vault: ManagedCrewView; crewId: string }) {
  const binding = vault.crews.find(item => item.crewId === crewId)
  const mcp = binding?.mcp ?? []
  const [connection, setConnection] = useState<CrewConnectionView | 'new'>()
  const { error, pending, run } = useWorkspaceAction()
  const [addingTool, setAddingTool] = useState(false)
  const gitConnections = vault.connections.filter(item => item.kind === 'git')
  const mcpConnections = vault.connections.filter(item => item.kind === 'mcp')
  const save = (repository: CrewRepositoryBinding | undefined, grants: CrewMcpGrant[]) =>
    api.workspaceCommand({ type: 'crew.integrations.save', crewId, repository, mcp: grants })
  function saveRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const remote = field(data, 'remote'), branch = field(data, 'branch'), id = field(data, 'connection')
    void run(() => save(remote ? { remote, branch, connectionId: id || undefined } : undefined, mcp))
  }
  function saveGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void run(async () => {
      const filter = field(data, 'filter')
      let argumentsMatch: CrewArguments | undefined
      if (filter) {
        const object: unknown = JSON.parse(filter)
        if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error('参数限制必须是 JSON 对象。')
        argumentsMatch = object as CrewArguments
      }
      const grant: CrewMcpGrant = { connectionId: field(data, 'connection'), tool: field(data, 'tool'),
        approval: field(data, 'approval') === 'automatic' ? 'automatic' : 'always', argumentsMatch }
      await save(binding?.repository, [...mcp.filter(item => item.connectionId !== grant.connectionId || item.tool !== grant.tool), grant])
      setAddingTool(false)
    })
  }
  return <div className="crew-integrations">
    <div>
      <h4>个人连接</h4>
      {!vault.vaultEnabled && <p className="team-muted">团队服务需要配置密钥库才能保存访问令牌。</p>}
      <ul className="crew-integration-list">{vault.connections.map(item => <li key={item.id}>
        <span>{item.name} · {item.kind.toUpperCase()}</span><Button type="button" variant="ghost" onClick={() => setConnection(item)}>管理</Button>
      </li>)}</ul>
      <Button type="button" variant="outline" onClick={() => setConnection('new')}>添加连接</Button>
    </div>
    <form className="team-form" key={JSON.stringify(binding?.repository)} onSubmit={saveRepository}>
      <h4>共享 Git 仓库</h4>
      <label>统一远端<Input type="url" name="remote" maxLength={2048} placeholder="https://github.com/org/repo.git" defaultValue={binding?.repository?.remote} /></label>
      <label>起始分支<Input name="branch" maxLength={128} defaultValue={binding?.repository?.branch ?? 'main'} /></label>
      <label>Git 凭据<Select name="connection" defaultValue={binding?.repository?.connectionId ?? ''}>
        <option value="">无需凭据</option>{gitConnections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select></label>
      <div className="ops-actions"><Button type="submit" disabled={pending}>保存仓库</Button>
        {binding?.repository && <Button type="button" variant="outline" disabled={pending} onClick={() => void run(() => save(undefined, mcp))}>解除绑定</Button>}</div>
    </form>
    <div>
      <h4>MCP 工具授权</h4>
      <ul className="crew-integration-list">{mcp.map(grant => <li key={grant.connectionId + '/' + grant.tool}>
        <span>{mcpConnections.find(item => item.id === grant.connectionId)?.name} · {grant.tool} · {grant.approval === 'always' ? '逐次审批' : '自动批准'}</span>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => void run(() => save(binding?.repository, mcp.filter(item => item !== grant)))}>移除</Button>
      </li>)}</ul>
      <Button type="button" variant="outline" disabled={!mcpConnections.length} onClick={() => setAddingTool(true)}>添加工具授权</Button>
    </div>
    <TeamError error={!addingTool ? error : ''} />
    {connection && <ConnectionEditor key={connection === 'new' ? 'new' : connection.id} api={api} vault={vault} connection={connection === 'new' ? undefined : connection} close={() => setConnection(undefined)} />}
    {addingTool && <Modal title="授权 MCP 工具" onClose={() => setAddingTool(false)}>
      <form className="team-form" onSubmit={saveGrant}>
        <label>个人连接<Select name="connection" required>{mcpConnections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
        <label>工具名称<Input name="tool" required maxLength={128} /></label>
        <label>审批方式<Select name="approval"><option value="always">逐次审批</option><option value="automatic">自动批准</option></Select></label>
        <label>参数限制（选填 JSON）<Textarea name="filter" rows={3} placeholder={'{"projectId":"project-1"}'} maxLength={8192} /></label>
        <TeamError error={error} />
        <Button type="submit" disabled={pending}>保存授权</Button>
      </form>
    </Modal>}
  </div>
}

export function CrewApprovalCard({ api, request }: { api: AssistantApi; request: CrewToolApproval }) {
  const { error, pending, run } = useWorkspaceAction()
  const decision = (approve: boolean) => void run(() => api.workspaceCommand({ type: 'crew.tool.approve', id: request.id, approve }))
  return <section className="crew-integrations-approval" aria-label="小队 MCP 审批">
    <strong>审批 MCP 调用 · {request.connection} / {request.tool}</strong>
    <pre>{JSON.stringify(request.arguments, null, 2)}</pre>
    <TeamError error={error} />
    <div className="ops-actions"><Button type="button" disabled={pending} onClick={() => decision(true)}>批准这次调用</Button>
      <Button type="button" variant="outline" disabled={pending} onClick={() => decision(false)}>拒绝</Button></div>
  </section>
}

export function CrewGitReceipt({ git }: { git: NonNullable<Turn['crewGit']> }) {
  return <Collapsible className="crew-integrations-revision">
    <CollapsibleTrigger>
      {git.conflicts?.length ? '共享 Git 仓库 · 存在合并冲突' : '共享 Git 仓库'} · <code>{git.revision.commit.slice(0, 10)}</code>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <p><code>{git.revision.ref}</code> <code>{git.revision.commit}</code></p>
      {!!git.conflicts?.length && <ul>{git.conflicts.map(item => <li key={item.ref}><code>{item.ref}</code> <code>{item.commit}</code></li>)}</ul>}
    </CollapsibleContent>
  </Collapsible>
}
