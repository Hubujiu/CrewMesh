import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { crewMcpOAuthCallbackPath } from '../shared/crew-integrations.js'
import type { CrewIntegrationCommand, CrewJson, CrewRepositoryBinding, ManagedCrewJob, ManagedCrewView } from '../shared/crew-integrations.js'
import type { WorkspaceResult } from '../shared/workspace.js'
import { callCrewMcpTool, describeCrewMcpTool, exchangeCrewOAuth } from './crew-mcp-client.js'
import { commitCrewGit, crewGitPath, crewGitWorkRef, joinCrewGit, listCrewGit, readCrewGit, readCrewGitEdit, resolveCrewGit, validCrewGitBranch } from './crew-git.js'
import type { ManagedGitTarget } from './crew-git.js'
import { CrewVault, crewAuthorization, crewConnectionView } from './crew-vault.js'
import type { CrewConnectionRecord } from './crew-vault.js'
import { crewArguments, crewObject, pendingManagedCall, permittedCrewTool } from './crew-managed.js'
import type { CrewOAuthProof, ManagedCrewBinding, ManagedCrewCall, ManagedCrewCallRequest } from './crew-managed.js'
import { canSuspendCrewForTool, crewNodeActive } from './crew-execution.js'
import type { CrewExecution, CrewExecutionNode } from './crew-execution.js'
import type { MachineRunRecord } from './machine-runs.js'
import type { State } from './state.js'

const day = 86_400_000
const sha = (input: string) => createHash('sha256').update(input).digest('base64url')
const toolName = /^[A-Za-z0-9_.-]{1,128}$/
function check<T>(value: T, error: string): asserts value { if (!value) throw new Error(error) }
const unavailable = '小队连接或当前运行授权已失效。'

export interface ManagedCrewWork { run: MachineRunRecord; execution: CrewExecution; node: CrewExecutionNode }

interface Host {
  read(): State
  write<T>(update: (state: State) => T): T
  observe(listener: () => void): () => void
  canOwn(state: State, organizationId: string, ownerId: string): boolean
  canConfigure(state: State, organizationId: string, ownerId: string, crewId: string): boolean
  canContinue(state: State, execution: CrewExecution, node: CrewExecutionNode): boolean
  job(state: State, token: string, id: string, lease: string): ManagedCrewWork
  resume(state: State, execution: CrewExecution, node: CrewExecutionNode, call: ManagedCrewCall, outcome: CrewJson): void
}

export class CrewService {
  private readonly vault: CrewVault
  private readonly refreshes = new Map<string, Promise<string | undefined>>()
  private readonly preparations = new Map<string, Promise<unknown>>()

  constructor(private readonly host: Host, env: NodeJS.ProcessEnv = process.env) { this.vault = new CrewVault(env) }

  private connection(state: State, organizationId: string, ownerId: string, id: string) {
    return state.managedCrew?.connections?.find(item => item.id === id && item.organizationId === organizationId && item.ownerId === ownerId)
  }

  private binding(state: State, organizationId: string, ownerId: string, crewId: string) {
    return state.managedCrew?.bindings?.find(item => item.crewId === crewId && item.organizationId === organizationId && item.ownerId === ownerId)
  }

  stamp(state: State, organizationId: string, ownerId: string, crewId: string) {
    const binding = this.binding(state, organizationId, ownerId, crewId)
    if (!binding || !binding.repository && !binding.mcp.length) return
    const ids = new Set([...binding.mcp.map(item => item.connectionId), ...(binding.repository?.connectionId ? [binding.repository.connectionId] : [])])
    const connections = Object.fromEntries([...ids].map(id => {
      const connection = this.connection(state, organizationId, ownerId, id)
      check(connection, '小队绑定的个人连接已撤销。请更新小队设置。')
      this.vault.endpoint(connection.url, connection.kind)
      check(!connection.sealed || this.vault.enabled, '团队服务的个人密钥库不可用。')
      return [id, connection.revision]
    }))
    if (binding.repository) this.vault.endpoint(binding.repository.remote, 'git')
    return { revision: binding.revision, connections }
  }

  activeBinding(state: State, execution: CrewExecution): ManagedCrewBinding | undefined {
    const snapshot = execution.managed
    if (!snapshot) return
    try {
      const stamp = this.stamp(state, execution.organizationId, execution.ownerId, execution.crewId)
      return stamp && stamp.revision === snapshot.revision && Object.entries(snapshot.connections).every(([id, revision]) => stamp.connections[id] === revision)
        ? this.binding(state, execution.organizationId, execution.ownerId, execution.crewId) : undefined
    } catch { return }
  }

  jobView(state: State, execution: CrewExecution): ManagedCrewJob | undefined {
    const binding = this.activeBinding(state, execution)
    if (!binding) return
    return {
      ...(binding.repository ? { repository: { remote: binding.repository.remote, branch: binding.repository.branch } } : {}),
      ...(binding.mcp.length ? { mcp: binding.mcp.map(item => ({ connectionId: item.connectionId,
        connection: this.connection(state, execution.organizationId, execution.ownerId, item.connectionId)!.name, tool: item.tool, approval: item.approval })) } : {}),
    }
  }

  view(state: State, organizationId: string, ownerId: string): ManagedCrewView | undefined {
    if (!this.host.canOwn(state, organizationId, ownerId)) return
    const data = state.managedCrew
    const owned = (item: { organizationId: string; ownerId: string }) => item.organizationId === organizationId && item.ownerId === ownerId
    return {
      vaultEnabled: this.vault.enabled, oauthEnabled: this.vault.enabled && !!this.vault.publicOrigin,
      connections: (data?.connections ?? []).filter(owned).map(crewConnectionView),
      crews: (data?.bindings ?? []).filter(item => owned(item) && this.host.canConfigure(state, organizationId, ownerId, item.crewId))
        .map(({ crewId, repository, mcp }) => ({ crewId, repository, mcp })),
      approvals: (data?.calls ?? []).flatMap(item => {
        if (!owned(item) || item.state !== 'approval' || item.expiresAt <= Date.now() || item.request.kind !== 'mcp') return []
        const waiting = this.waiting(state, item)
        const connection = this.connection(state, organizationId, ownerId, item.request.connectionId)
        return waiting && connection ? [{ id: item.id, conversationId: waiting.execution.conversationId, turnId: waiting.execution.turnId, crewId: waiting.execution.crewId,
          tool: item.request.tool, connection: connection.name, arguments: item.request.arguments, expiresAt: item.expiresAt }] : []
      }),
    }
  }

  command(state: State, organizationId: string, ownerId: string, command: CrewIntegrationCommand): WorkspaceResult {
    check(this.host.canOwn(state, organizationId, ownerId), '当前账号无法管理此组织中的个人连接。')
    const data = state.managedCrew ??= {}
    if (command.type === 'crew.connection.save' || command.type === 'crew.connection.oauth') {
      check(command.id === undefined || this.connection(state, organizationId, ownerId, command.id), '个人连接不可用。')
      const prior = command.id ? this.connection(state, organizationId, ownerId, command.id) : undefined
      check(prior || (data.connections ?? []).filter(item => item.organizationId === organizationId && item.ownerId === ownerId).length < 40, '此组织的个人连接数量已达上限。')
      const record = this.vault.connection(command.type === 'crew.connection.save' ? command : { ...command, kind: 'mcp', secret: { type: 'none' } }, organizationId, ownerId, prior)
      if (command.type === 'crew.connection.save') {
        data.connections = [...(data.connections ?? []).filter(item => item.id !== record.id), record]
        return { id: record.id }
      }
      check(this.vault.enabled && this.vault.publicOrigin, '团队服务尚未配置 MCP OAuth 回调地址及密钥库。')
      const oauth = this.vault.oauth(command.oauth), verifier = randomBytes(32).toString('base64url'), token = randomBytes(32).toString('base64url')
      const digest = sha(token), expiresAt = Date.now() + 10 * 60_000
      const pending = (data.oauth ?? []).filter(item => item.expiresAt > Date.now())
      check(pending.filter(item => item.organizationId === organizationId && item.ownerId === ownerId).length < 5, '请先完成或等待已有的授权请求过期。')
      data.oauth = [...pending, { digest, organizationId, ownerId, connection: record, priorRevision: prior?.revision, expiresAt, sealed: this.vault.seal({ oauth, verifier }, `oauth:${organizationId}:${ownerId}:${digest}`) }]
      const url = new URL(oauth.authorizationUrl)
      url.search = new URLSearchParams({ response_type: 'code', client_id: oauth.clientId, redirect_uri: this.vault.publicOrigin + crewMcpOAuthCallbackPath,
        code_challenge: sha(verifier), code_challenge_method: 'S256', resource: record.url, state: token, ...(oauth.scope ? { scope: oauth.scope } : {}) }).toString()
      return { crewAuthorizationUrl: url.href }
    }
    if (command.type === 'crew.connection.remove') {
      const connection = this.connection(state, organizationId, ownerId, command.id)
      check(connection, '个人连接不可用。')
      data.connections = data.connections?.filter(item => item !== connection)
      data.oauth = data.oauth?.filter(item => item.connection.id !== connection.id)
      for (const binding of data.bindings ?? []) {
        if (binding.organizationId !== organizationId || binding.ownerId !== ownerId) continue
        const mcp = binding.mcp.filter(item => item.connectionId !== connection.id)
        const repository = binding.repository?.connectionId === connection.id ? undefined : binding.repository
        if (mcp.length !== binding.mcp.length || repository !== binding.repository) Object.assign(binding, { mcp, repository, revision: randomUUID() })
      }
      return {}
    }
    if (command.type === 'crew.tool.approve') {
      const item = data.calls?.find(call => call.id === command.id && call.organizationId === organizationId && call.ownerId === ownerId)
      check(item && item.state === 'approval' && item.expiresAt > Date.now() && typeof command.approve === 'boolean', '此审批已处理或不可用。')
      const waiting = this.waiting(state, item)
      check(waiting, unavailable)
      if (command.approve) item.state = 'ready'
      else this.complete(state, item, 'denied', { status: 'denied', message: '账号所有者拒绝了工具调用。' })
      waiting.execution.updatedAt = Date.now()
      return {}
    }

    check(this.host.canConfigure(state, organizationId, ownerId, command.crewId), '仅小队所有者可管理自己的小队连接。')
    let repository: CrewRepositoryBinding | undefined
    if (command.repository !== undefined) {
      check(command.repository && validCrewGitBranch(command.repository.branch), '请输入有效的基准分支。')
      const remote = this.vault.endpoint(command.repository.remote, 'git'), connectionId = command.repository.connectionId
      if (connectionId !== undefined) {
        const connection = this.connection(state, organizationId, ownerId, connectionId)
        check(connection?.kind === 'git' && connection.url === remote, '选择与此远端匹配的个人 Git 连接。')
      }
      repository = { remote, branch: command.repository.branch, ...(connectionId ? { connectionId } : {}) }
    }
    check(Array.isArray(command.mcp) && command.mcp.length <= 24, '小队 MCP 工具数量无效。')
    const mcp = command.mcp.map(grant => {
      check(grant && typeof grant.tool === 'string' && toolName.test(grant.tool) && (grant.approval === 'always' || grant.approval === 'automatic'), '小队工具授权无效。')
      check(this.connection(state, organizationId, ownerId, grant.connectionId)?.kind === 'mcp', '请选择此账号的 MCP 连接。')
      return { connectionId: grant.connectionId, tool: grant.tool, approval: grant.approval,
        ...(grant.argumentsMatch !== undefined ? { argumentsMatch: crewArguments(grant.argumentsMatch, 4_096) } : {}) }
    })
    check(new Set(mcp.map(item => `${item.connectionId}:${item.tool}`)).size === mcp.length, '小队工具授权重复。')
    const previous = this.binding(state, organizationId, ownerId, command.crewId)
    const next = { repository, mcp }
    if (previous && JSON.stringify([previous.repository, previous.mcp]) === JSON.stringify([repository, mcp])) return {}
    data.bindings = [...(data.bindings ?? []).filter(item => item !== previous), { ...next, crewId: command.crewId, organizationId, ownerId, revision: randomUUID() }]
    return {}
  }

  async completeOAuth(stateToken: string, code: string) {
    check(this.vault.publicOrigin && /^[A-Za-z0-9_-]{43}$/.test(stateToken) && code && code.length <= 2_000, 'OAuth 授权已失效。')
    const digest = sha(stateToken)
    const item = this.host.write(state => {
      const pending = state.managedCrew?.oauth
      const item = pending?.find(record => record.digest === digest && record.expiresAt > Date.now())
      check(item && this.host.canOwn(state, item.organizationId, item.ownerId), 'OAuth 授权已失效。')
      state.managedCrew!.oauth = pending!.filter(record => record !== item)
      return item
    })
    const { oauth, verifier } = this.vault.open<CrewOAuthProof>(item.sealed, `oauth:${item.organizationId}:${item.ownerId}:${item.digest}`)
    const secret = await exchangeCrewOAuth({ tokenUrl: this.vault.endpoint(oauth.tokenUrl, 'oauth'), clientId: oauth.clientId, clientSecret: oauth.clientSecret,
      resource: this.vault.endpoint(item.connection.url, 'mcp'), fields: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: this.vault.publicOrigin + crewMcpOAuthCallbackPath } }, AbortSignal.timeout(15_000))
    this.host.write(state => {
      check(this.host.canOwn(state, item.organizationId, item.ownerId), unavailable)
      const current = this.connection(state, item.organizationId, item.ownerId, item.connection.id)
      check(current?.revision === item.priorRevision, '连接已修改，请重新授权。')
      const data = state.managedCrew ??= {}
      data.connections = [...(data.connections ?? []).filter(item => item !== current), this.vault.updateSecret(item.connection, secret)]
    })
  }

  private async authorization(connection: CrewConnectionRecord, signal: AbortSignal) {
    const secret = this.vault.credential(connection)
    if (secret.type !== 'oauth' || !secret.expiresAt || secret.expiresAt > Date.now() + 30_000) return crewAuthorization(secret)
    check(secret.refreshToken, '个人连接的 OAuth 授权已过期，请重新连接。')
    const key = `${connection.id}:${connection.revision}`
    let refresh = this.refreshes.get(key)
    if (!refresh) {
      // Refresh token rotation is shared across simultaneous requests for this connection.
      refresh = exchangeCrewOAuth({ tokenUrl: this.vault.endpoint(secret.tokenUrl, 'oauth'), clientId: secret.clientId, clientSecret: secret.clientSecret,
        resource: connection.url, previousRefresh: secret.refreshToken, fields: { grant_type: 'refresh_token', refresh_token: secret.refreshToken } }, AbortSignal.timeout(15_000))
        .then(next => this.host.write(state => {
          const current = this.connection(state, connection.organizationId, connection.ownerId, connection.id)
          check(current?.revision === connection.revision && this.host.canOwn(state, connection.organizationId, connection.ownerId), unavailable)
          Object.assign(current, this.vault.updateSecret(current, next))
          return crewAuthorization(next)
        })).finally(() => this.refreshes.delete(key))
      this.refreshes.set(key, refresh)
    }
    const auth = await refresh
    signal.throwIfAborted()
    return auth
  }

  private async gitTarget(work: ManagedCrewWork | { execution: CrewExecution; node: CrewExecutionNode }, binding: CrewRepositoryBinding, signal: AbortSignal, authorizeWrite: () => void): Promise<ManagedGitTarget> {
    const connection = binding.connectionId && this.connection(this.host.read(), work.execution.organizationId, work.execution.ownerId, binding.connectionId)
    const authorization = connection ? await this.authorization(connection, signal) : undefined
    return { remote: this.vault.endpoint(binding.remote, 'git'), authorization, signal, authorizeWrite }
  }

  async machineTool(token: string, raw: { id: string; lease: string; method: string; arguments?: unknown }) {
    const { id, lease, method } = raw ?? {}
    const current = (state = this.host.read()) => {
      const work = this.host.job(state, token, id, lease)
      const binding = this.activeBinding(state, work.execution)
      check(binding, unavailable)
      return { ...work, binding }
    }
    const work = current(), args = crewObject(raw?.arguments ?? {})
    const signal = AbortSignal.timeout(62_000)
    if (method === 'prepare_repository') {
      const repository = work.binding.repository
      check(repository, '请先为小队配置统一远端。')
      if (work.run.crew!.gitPrepared && work.node.repository) return { revision: work.node.repository, conflicts: work.node.repositoryConflicts ?? [] }
      const key = `${id}:${sha(lease)}`
      let preparation = this.preparations.get(key)
      if (!preparation) {
        preparation = (async () => {
          const target = await this.gitTarget(work, repository, signal, () => { current() })
          const original = work.node.repository ?? await resolveCrewGit(target, `refs/heads/${repository.branch}`)
          const children = work.node.repositoryInputs ?? []
          const joined = children.length ? await joinCrewGit(target, original, children, crewGitWorkRef(work.execution.id, work.node.id))
            : { revision: original, conflicts: work.node.repositoryConflicts ?? [] }
          return this.host.write(state => {
            const { node, run, execution } = current(state)
            node.repository = joined.revision; node.repositoryInputs = undefined; node.repositoryConflicts = joined.conflicts.length ? [...joined.conflicts] : undefined
            run.crew!.gitPrepared = true
            execution.updatedAt = Date.now()
            return joined
          })
        })().finally(() => this.preparations.delete(key))
        this.preparations.set(key, preparation)
      }
      return preparation
    }
    if (method === 'list_crew_repository' || method === 'read_crew_repository') {
      const repo = work.binding.repository
      const revision = args.commit === undefined || args.commit === work.node.repository?.commit ? work.node.repository : work.node.repositoryConflicts?.find(item => item.commit === args.commit)
      check(repo && work.run.crew?.gitPrepared && revision, '此步骤的仓库提交不可访问。')
      const target = await this.gitTarget(work, repo, signal, () => { current() })
      const offset = args.offset === undefined ? 0 : args.offset
      check(typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0, '读取位置无效。')
      const result = method === 'list_crew_repository' ? await listCrewGit(target, revision, args.prefix === undefined ? undefined : crewGitPath(args.prefix))
        : await readCrewGit(target, revision, crewGitPath(args.path), offset)
      current()
      return result
    }
    if (method === 'describe_crew_mcp') {
      const grant = permittedCrewTool(work.binding.mcp, String(args.connectionId), String(args.tool))
      check(grant, '此小队尚未获准使用该 MCP 工具。')
      const connector = this.connection(this.host.read(), work.execution.organizationId, work.execution.ownerId, grant.connectionId)!
      const authorization = await this.authorization(connector, signal)
      current()
      const result = await describeCrewMcpTool(this.vault.endpoint(connector.url, 'mcp'), authorization, grant.tool, signal)
      current()
      return { result, argumentsMatch: grant.argumentsMatch, approval: grant.approval }
    }

    return this.host.write(state => {
      const { execution, node, binding, run } = current(state)
      let request: ManagedCrewCallRequest, needsApproval = false
      if (method === 'commit_crew_repository') {
        check(binding.repository && node.repository && run.crew?.gitPrepared, '请先加载此步骤的统一 Git 仓库。')
        const edit = readCrewGitEdit(args)
        const resolvedParents = edit.resolveConflicts ? node.repositoryConflicts : undefined
        check(!edit.resolveConflicts || resolvedParents?.length, '当前步骤没有待解决的 Git 冲突。')
        request = { kind: 'git', base: node.repository, edit, ...(resolvedParents ? { resolvedParents } : {}) }
      } else {
        check(method === 'call_crew_mcp' && typeof args.connectionId === 'string' && typeof args.tool === 'string', '小队工具不可用。')
        const values = crewArguments(args.arguments ?? {})
        const grant = permittedCrewTool(binding.mcp, args.connectionId, args.tool, values)
        check(grant, '此小队尚未获准对这些资源使用该 MCP 工具。')
        request = { kind: 'mcp', connectionId: grant.connectionId, tool: grant.tool, arguments: values }
        needsApproval = grant.approval === 'always'
      }
      const checkpoint = args.checkpoint
      check(typeof checkpoint === 'string' && checkpoint.length <= 4_000 && !checkpoint.includes('\0'), '请提供 4000 字符以内的工具调用检查点。')
      const data = state.managedCrew ??= {}, calls = data.calls ??= []
      const fingerprint = sha(JSON.stringify(request))
      const duplicate = calls.find(item => item.executionId === execution.id && item.nodeId === node.id && item.agentId === node.agentId && item.fingerprint === fingerprint)
      if (duplicate) return { id: duplicate.id, status: duplicate.state, result: duplicate.result }
      check(canSuspendCrewForTool(execution), '已达到小队协作步数上限。')
      if (request.kind === 'git') check(request.edit.expectedCommit === request.base.commit, '小队仓库提交已变化，请重新读取当前提交。')
      const prompt = node.toolContext ??= run.prompt
      const item: ManagedCrewCall = { id: randomUUID(), organizationId: execution.organizationId, ownerId: execution.ownerId, executionId: execution.id, nodeId: node.id, agentId: node.agentId,
        request, fingerprint, checkpoint, prompt, state: needsApproval ? 'approval' : 'ready', expiresAt: Date.now() + day }
      calls.push(item)
      node.status = 'waiting_tool'; node.jobId = undefined; node.toolCallId = item.id
      run.status = 'suspended'; run.updatedAt = Date.now()
      execution.updatedAt = run.updatedAt
      return { id: item.id, status: item.state, suspended: true }
    })
  }

  private waiting(state: State, item: ManagedCrewCall) {
    const execution = state.crewExecutions?.find(run => run.id === item.executionId && run.ownerId === item.ownerId && run.organizationId === item.organizationId)
    const node = execution?.nodes.find(node => node.id === item.nodeId && node.agentId === item.agentId && node.status === 'waiting_tool' && node.toolCallId === item.id)
    if (!execution || !node || !crewNodeActive(execution.nodes[0]) || !this.host.canContinue(state, execution, node)) return
    const binding = this.activeBinding(state, execution)
    if (!binding) return
    if (item.request.kind === 'git' ? !binding.repository : !permittedCrewTool(binding.mcp, item.request.connectionId, item.request.tool, item.request.arguments)) return
    return { execution, node, binding }
  }

  private complete(state: State, item: ManagedCrewCall, status: ManagedCrewCall['state'], result: CrewJson) {
    const active = this.waiting(state, item)
    item.state = status; item.result = result
    if (active) this.host.resume(state, active.execution, active.node, item, result)
  }

  private async perform(id: string, signal: AbortSignal) {
    const current = () => {
      const state = this.host.read(), item = state.managedCrew?.calls?.find(item => item.id === id && item.state === 'executing')
      const waiting = item && this.waiting(state, item)
      check(item && waiting, unavailable)
      return { ...waiting, item, state }
    }
    const work = current(), request = work.item.request
    let result: CrewJson, status: 'completed' | 'failed', revision: import('../shared/crew-integrations.js').CrewGitRevision | undefined
    try {
      if (request.kind === 'git') {
        const target = await this.gitTarget(work, work.binding.repository!, signal, () => { current() })
        revision = await commitCrewGit(target, request.base, crewGitWorkRef(work.execution.id, work.node.id), request.edit, request.resolvedParents)
        result = { status: 'completed', revision: { ...revision } }; status = 'completed'
      } else {
        const connection = this.connection(work.state, work.execution.organizationId, work.execution.ownerId, request.connectionId)!
        const authorization = await this.authorization(connection, signal)
        current()
        const response = await callCrewMcpTool(this.vault.endpoint(connection.url, 'mcp'), authorization, request.tool, request.arguments, signal)
        status = response.isError ? 'failed' : 'completed'
        result = { status, result: response.result }
      }
    } catch {
      // A failed transport may have already reached a side-effecting upstream tool.
      status = 'failed'
      result = { status: 'uncertain', message: '未能确认远端操作结果。请核对远端状态后决定是否重试。' }
    }
    this.host.write(state => {
      const item = state.managedCrew?.calls?.find(item => item.id === id && item.state === 'executing')
      if (!item) return
      const active = this.waiting(state, item)
      if (active && revision) {
        active.node.repository = revision
        if (request.kind === 'git' && request.resolvedParents) active.node.repositoryConflicts = undefined
      }
      this.complete(state, item, !active || (result as { status?: unknown }).status === 'uncertain' ? 'uncertain' : status, result)
    })
  }

  start() {
    const active = new Map<string, AbortController>()
    const state = this.host.read()
    if (state.managedCrew?.calls?.some(item => item.state === 'executing')) this.host.write(next => {
      for (const item of next.managedCrew?.calls ?? []) if (item.state === 'executing') {
        this.complete(next, item, 'uncertain', { status: 'uncertain', message: '服务重启，远端操作结果待核对。' })
      }
    })
    let timer: ReturnType<typeof setTimeout> | undefined, stopped = false
    const schedule = () => {
      if (stopped) return
      clearTimeout(timer)
      const now = Date.now(), state = this.host.read(), calls = state.managedCrew?.calls ?? []
      for (const [id, controller] of active) {
        const item = calls.find(record => record.id === id)
        if (!item || item.state !== 'executing' || !this.waiting(state, item)) controller.abort()
      }
      const invalid = (state: State, item: ManagedCrewCall) => pendingManagedCall(item.state) && (!this.waiting(state, item) || item.expiresAt <= now)
      if (calls.some(item => invalid(state, item))) this.host.write(next => {
        for (const item of next.managedCrew?.calls ?? []) if (invalid(next, item)) {
          const status = item.state === 'executing' ? 'uncertain' : 'denied'
          this.complete(next, item, status, { status, message: '工具授权已撤销或过期。' })
        }
      })
      while (active.size < 4) {
        const latest = this.host.read()
        const ready = latest.managedCrew?.calls?.find(item => item.state === 'ready' && !invalid(latest, item))
        if (!ready) break
        const controller = new AbortController()
        active.set(ready.id, controller)
        this.host.write(state => {
          const item = state.managedCrew!.calls!.find(item => item.id === ready.id)!
          item.state = 'executing'; item.startedAt = Date.now()
        })
        void this.perform(ready.id, AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)])).catch(() => {
          // A durable executing state is conservatively recovered as uncertain on restart.
        }).finally(() => { active.delete(ready.id); schedule() })
      }
      const deadlines = (this.host.read().managedCrew?.calls ?? []).filter(item => pendingManagedCall(item.state)).map(item => item.expiresAt)
      if (deadlines.length) { timer = setTimeout(schedule, Math.max(1, Math.min(2_147_483_647, Math.min(...deadlines) - Date.now()))); timer.unref() }
    }
    const unobserve = this.host.observe(schedule)
    schedule()
    return () => { stopped = true; unobserve(); clearTimeout(timer); for (const controller of active.values()) controller.abort() }
  }
}
