import type { Account } from '../shared/workspace-access'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { AuthenticationError } from '../shared/workspace-access'
import type { CliTaskCreateInput } from '../shared/cli-tasks'
import type { MachineRegistration } from '../shared/machines'
import type { CredentialEncryption } from './codex-launch-settings'
import { maxTaskAttachmentBytes, maxTaskCommentAttachmentBytes } from '../shared/project'
import { crewArtifactMaxBytes } from '../shared/crew-workspace'
import { conversationAttachmentPath, maxConversationAttachmentBytes } from '../shared/conversation-execution'
import type { TaskAttachment, TaskAttachmentTarget } from '../shared/project'
import { slackSignInApiPath } from '../shared/slack-signin'
import { sharedSkillUploadPath } from '../shared/space-skills'
import { validateSupportFiles } from '../shared/skill-package'
import { executionEventsPath, readTeamEvents } from '../shared/team-events'
import type { SlackSignInAuthorization, SlackSignInLogin, SlackSignInProof } from '../shared/slack-signin'
import type {
  AccountCommand, AccountDeletionResult, AccountView, BeginCrewDelegate, BeginTurn, FinishCrewDelegate,
  FinishTurn, SaveWorkspaceAgent, TeamTransport, WorkspaceCommand, WorkspaceResult, WorkspaceView,
} from '../shared/workspace'

interface Login {
  account: Account
  token: string
}

type LoginEmailCommand = Extract<WorkspaceCommand, { type: 'profile.loginEmail.requestCode' | 'profile.loginEmail.confirm' }>

interface SavedAccounts {
  currentId: string | null
  accounts: { account: Account; credentials: string }[]
  organizations: Record<string, string>
}

function emptyView(account: Account | null): WorkspaceView {
  return {
    account, organizations: [], organizationId: null, spaces: [], members: [], teamInvitations: [],
    chatInvitations: [], agentRequests: [], agents: [], conversations: [],
  }
}

export function remoteWorkspace(server: string, transport: typeof fetch = fetch): TeamTransport {
  async function jsonRequest<T>(path: string, options: RequestInit): Promise<T> {
    let response: Response
    try {
      response = await transport(new URL(path, server), { ...options, signal: AbortSignal.timeout(10_000), redirect: 'error' })
    } catch {
      throw new Error('无法连接团队服务。')
    }
    const payload = await response.json().catch(() => { throw new Error('团队服务返回了无效响应。') })
    if (response.status === 401) throw new AuthenticationError('登录已失效，请重新登录。')
    if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : '团队操作失败。')
    return payload.result as T
  }
  function request<T>(method: string, token?: string, organizationId?: string | null, input?: unknown, path = '/api/workspace'): Promise<T> {
    return jsonRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ method, organizationId, input }) })
  }
  function signInRequest<T>(action: 'start' | 'redeem' | 'cancel', input: unknown) {
    return jsonRequest<T>(`${slackSignInApiPath}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
  }
  async function requestAttachment(path: string, token: string, query: Record<string, string>, init: RequestInit) {
    const url = new URL(path, server)
    url.search = new URLSearchParams(query).toString()
    let response: Response
    try {
      response = await transport(url, {
        ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers },
        signal: AbortSignal.timeout(30_000), redirect: 'error',
      })
    } catch { throw new Error('无法连接团队服务，请重试。') }
    if (response.status === 401) throw new AuthenticationError('登录已失效，请重新登录。')
    if (!response.ok) {
      const payload = await response.json().catch(() => undefined)
      throw new Error(typeof payload?.error === 'string' ? payload.error : '团队服务无法处理附件。')
    }
    return response
  }

  async function uploadAttachment(path: string, token: string, query: Record<string, string>, name: string, bytes: Uint8Array): Promise<TaskAttachment> {
    const response = await requestAttachment(path, token, query, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-CrewMesh-File-Name': encodeURIComponent(name) },
      body: new Uint8Array(bytes),
    })
    const { result } = await response.json().catch(() => { throw new Error('团队服务返回了无效附件记录。') }) as { result?: Partial<TaskAttachment> }
    if (!result || typeof result.id !== 'string' || typeof result.name !== 'string' || result.size !== bytes.length) throw new Error('团队服务返回了无效附件记录。')
    return { id: result.id, name: result.name, size: result.size }
  }

  async function downloadAttachment(path: string, token: string, query: Record<string, string>, maximumBytes: number) {
    const response = await requestAttachment(path, token, query, { method: 'GET', headers: { Accept: 'application/octet-stream' } })
    if (!response.body || response.headers.get('Content-Type')?.split(';')[0] !== 'application/octet-stream') throw new Error('团队服务返回了无效附件。')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.length
        if (size > maximumBytes) {
          await reader.cancel().catch(() => undefined)
          throw new Error('附件超过允许的大小。')
        }
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    return bytes
  }

  return {
    listSessionCliSpaces: token => request('cli.spaces', token),
    readSessionCliTasks: (token, organizationId, spaceId, after) => request('cli.tasks', token, organizationId, { spaceId, after }),
    createSessionCliTask: (token, input) => request('cli.createTask', token, input.organizationId, input),
    authenticate: input => request('authenticate', undefined, undefined, input),
    slackSignIn: {
      available: async () => await jsonRequest(slackSignInApiPath, { method: 'GET' }) === true,
      start: input => signInRequest<SlackSignInAuthorization>('start', input),
      redeem: proof => signInRequest<SlackSignInLogin>('redeem', proof),
      cancel: input => signInRequest<void>('cancel', input),
    },
    logout: token => request('logout', token),
    deleteAccount: (token, input) => request('deleteAccount', token, undefined, input),
    snapshot: (token, organizationId) => request('snapshot', token, organizationId),
    registerMachine: (token, organizationId, input) => request('registerMachine', token, organizationId, input),
    async streamExecutionEvents(token, organizationId, changed, signal) {
      const url = new URL(executionEventsPath, server)
      url.searchParams.set('organization', organizationId)
      const connection = new AbortController()
      const timeout = setTimeout(() => connection.abort(), 10_000)
      try {
        const response = await transport(url, { signal: AbortSignal.any([signal, connection.signal]), redirect: 'error',
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' } })
        clearTimeout(timeout)
        if (response.status === 401) throw new AuthenticationError('登录已失效。')
        if (!response.ok) throw new Error('无法订阅运行事件。')
        await readTeamEvents(response, value => {
          if (!value || typeof value !== 'object' || !('revision' in value) || typeof value.revision !== 'string') throw new Error('运行事件无效。')
          changed()
        }, signal)
      } finally {
        clearTimeout(timeout)
        connection.abort()
      }
    },
    onboardingEvidence: token => request('onboardingEvidence', token),
    command: async (token, organizationId, command) => {
      if (command.type !== 'spaceSkill.upload') return request('command', token, organizationId, command)
      const { name, description, body, supportFiles } = command.input
      const encoded = validateSupportFiles(supportFiles ?? [], Buffer.byteLength(body, 'utf8')).map(({ path, bytes }) => ({
        path, size: bytes.length, encoding: 'base64' as const, content: bytes.toString('base64'),
      }))
      return request('command', token, organizationId,
        { ...command, input: { name, description, body, supportFiles: encoded } }, sharedSkillUploadPath)
    },
    saveAgent: (token, organizationId, input) => request('saveAgent', token, organizationId, input),
    beginTurn: (token, organizationId, input) => request('beginTurn', token, organizationId, input),
    checkRun: (token, conversationId, lease) => request('checkRun', token, undefined, { conversationId, lease }),
    beginCrewDelegate: (token, input) => request('beginCrewDelegate', token, undefined, input),
    finishCrewDelegate: (token, input) => request('finishCrewDelegate', token, undefined, input),
    finishTurn: (token, input) => request('finishTurn', token, undefined, input),
    cliRunSpaces: (token, conversationId, lease, spaceId) => request('cliRunSpaces', token, undefined, { conversationId, lease, spaceId }),
    listCliRunTasks: (token, conversationId, lease, organizationId, spaceId, after) => request('listCliRunTasks', token, undefined, { conversationId, lease, organizationId, spaceId, after }),
    createCliRunTask: (token, conversationId, lease, input) => request('createCliRunTask', token, undefined, { conversationId, lease, request: input }),
    stageConversationAttachment: (token, organizationId, requestId, name, bytes) =>
      uploadAttachment(conversationAttachmentPath, token, { organizationId: organizationId ?? '', requestId }, name, bytes),
    downloadConversationAttachment: (token, organizationId, conversationId, attachmentId) =>
      downloadAttachment(conversationAttachmentPath + '/' + encodeURIComponent(attachmentId), token, { organizationId: organizationId ?? '', conversationId }, maxConversationAttachmentBytes),
    stageTaskCommentAttachment: (token, organizationId, taskId, name, bytes) =>
      uploadAttachment('/api/task-comment-attachments/stage', token, { organizationId: organizationId ?? '', taskId }, name, bytes),
    downloadTaskCommentAttachment: (token, organizationId, taskId, commentId, attachmentId) =>
      downloadAttachment(`/api/task-comment-attachments/${encodeURIComponent(attachmentId)}`, token, { organizationId: organizationId ?? '', taskId, commentId }, maxTaskCommentAttachmentBytes),
    uploadTaskAttachment(token, organizationId, target, name, bytes) {
      const path = target.kind === 'draft'
        ? `/api/task-attachments/drafts/${encodeURIComponent(target.spaceId)}/${encodeURIComponent(target.draftId)}`
        : `/api/tasks/${encodeURIComponent(target.taskId)}/attachments`
      return uploadAttachment(path, token, { organizationId: organizationId ?? '' }, name, bytes)
    },
    downloadTaskAttachment: (token, organizationId, taskId, attachmentId) =>
      downloadAttachment(`/api/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(attachmentId)}`, token, { organizationId: organizationId ?? '' }, maxTaskAttachmentBytes),
    downloadCrewArtifact: (token, organizationId, conversationId, fileId) =>
      downloadAttachment(`/api/crew-artifacts/${encodeURIComponent(fileId)}`, token, { organizationId: organizationId ?? '', conversationId }, crewArtifactMaxBytes),
  }
}

export class WorkspaceSession {
  private readonly accounts = new Map<string, Login & { credentials?: string }>()
  private readonly unreadableAccounts = new Map<string, SavedAccounts['accounts'][number]>()
  private readonly organizations = new Map<string, string>()
  private currentId: string | null = null
  private deferredSelection?: string
  private requestId = 0
  private disconnected?: string
  private json = ''
  private executionObserver?: () => void
  private executionStream?: { login: Login; organizationId: string; controller: AbortController }
  view = emptyView(null)

  constructor(
    private readonly transport: TeamTransport,
    private readonly file: string,
    private readonly server: string,
    private readonly encryption?: CredentialEncryption,
  ) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as SavedAccounts
      this.currentId = saved.currentId
      for (const [accountId, organizationId] of Object.entries(saved.organizations)) this.organizations.set(accountId, organizationId)
      for (const entry of saved.accounts) this.unreadableAccounts.set(entry.account.id, entry)
      this.restoreRememberedAccounts()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (this.currentId && !this.accounts.has(this.currentId)) {
      if (this.unreadableAccounts.has(this.currentId) && !this.encryption?.isEncryptionAvailable()) {
        this.deferredSelection = this.currentId
      }
      this.currentId = null
    }
    this.view = emptyView(this.login?.account ?? null)
  }

  get account(): AccountView {
    return {
      current: this.view.account, remembered: [...this.accounts.values()].map(item => item.account),
      mode: 'server', server: this.server, syncError: this.disconnected,
    }
  }

  get context() {
    return `${this.currentId ?? ''}:${this.view.organizationId ?? ''}`
  }

  get slackSignIn() { return this.transport.slackSignIn }

  private get login(): Login | undefined {
    return this.currentId ? this.accounts.get(this.currentId) : undefined
  }

  private requireLogin() {
    const login = this.login
    if (!login) throw new AuthenticationError('请先登录。')
    return login
  }

  async registerMachine(accountId: string, input: MachineRegistration) {
    const login = this.requireLogin()
    const organizationId = this.view.organizationId
    if (!organizationId || login.account.id !== accountId || !this.view.supportsMachineRegistration || !this.transport.registerMachine) {
      throw new Error('请登录支持本机登记的团队账号。')
    }
    const result = await this.transport.registerMachine(login.token, organizationId, input)
    if (this.login !== login) throw new Error('团队账号已切换，请重新连接本机。')
    return result
  }

  private save(): void {
    const accounts = new Map(this.unreadableAccounts)
    if (this.encryption?.isEncryptionAvailable()) {
      for (const login of this.accounts.values()) {
        login.credentials ??= this.encryption.encryptString(login.token).toString('base64')
        accounts.set(login.account.id, { account: login.account, credentials: login.credentials })
      }
    }
    const saved: SavedAccounts = { currentId: this.deferredSelection ?? this.currentId, accounts: [...accounts.values()],
      organizations: Object.fromEntries(this.organizations) }
    mkdirSync(dirname(this.file), { recursive: true })
    const pending = `${this.file}.tmp`
    writeFileSync(pending, JSON.stringify(saved), { encoding: 'utf8', mode: 0o600 })
    renameSync(pending, this.file)
  }

  restoreRememberedAccounts(): string | undefined {
    if (!this.encryption?.isEncryptionAvailable()) return
    for (const [id, { account, credentials }] of this.unreadableAccounts) {
      try {
        const token = this.encryption.decryptString(Buffer.from(credentials, 'base64'))
        if (!this.accounts.has(id)) this.accounts.set(id, { account, token, credentials })
        this.unreadableAccounts.delete(id)
      } catch { /* Preserve existing credentials so the account can be recovered later. */ }
    }
    if (this.deferredSelection && this.accounts.has(this.deferredSelection)) return this.deferredSelection
  }

  async cliSpaces() {
    const catalog = await this.transport.listSessionCliSpaces(this.requireLogin().token)
    return { ...catalog, currentOrganizationId: this.view.organizationId }
  }

  cliTasks(organizationId: string, spaceId: string, after?: number) {
    return this.transport.readSessionCliTasks(this.requireLogin().token, organizationId, spaceId, after)
  }

  cliCreateTask(input: CliTaskCreateInput) {
    return this.transport.createSessionCliTask(this.requireLogin().token, input)
  }

  observeExecutionChanges(changed: () => void) {
    this.executionObserver = changed
    this.updateExecutionStream()
    return () => {
      if (this.executionObserver !== changed) return
      this.executionObserver = undefined
      this.updateExecutionStream()
    }
  }

  private updateExecutionStream() {
    const login = this.login, organizationId = this.view.organizationId
    const subscribe = this.transport.streamExecutionEvents
    const current = this.executionStream
    if (current && this.executionObserver && current.login === login && current.organizationId === organizationId) return
    current?.controller.abort()
    this.executionStream = undefined
    if (!this.executionObserver || !login || !organizationId || !subscribe || !this.view.supportsExecutionEvents) return
    const stream = { login, organizationId, controller: new AbortController() }
    this.executionStream = stream
    const { signal } = stream.controller
    void (async () => {
      let retry = 1000
      while (!signal.aborted) {
        try {
          await subscribe(login.token, organizationId, () => {
            if (this.executionStream !== stream || this.login !== login) return
            retry = 1000
            this.executionObserver?.()
          }, signal)
        } catch (error) {
          if (error instanceof AuthenticationError && this.executionStream === stream) {
            this.executionObserver?.()
            return
          }
        }
        await delay(retry, undefined, { signal }).catch(() => undefined)
        retry = Math.min(retry * 2, 30_000)
      }
    })()
  }

  async refresh(requireLatest = false): Promise<boolean> {
    const login = this.login
    if (!login) { this.updateExecutionStream(); return false }
    const requestId = ++this.requestId
    const superseded = () => {
      if (requireLatest) throw new Error('组织状态刚刚更新，请重新打开地址。')
      return false
    }
    let view: WorkspaceView
    const previousError = this.disconnected
    try {
      view = await this.transport.snapshot(login.token, this.organizations.get(login.account.id) ?? null)
    } catch (error) {
      if (requestId !== this.requestId) return superseded()
      const message = String(error instanceof Error ? error.message : error)
      this.disconnected = message
      if (error instanceof AuthenticationError) {
        this.accounts.delete(login.account.id)
        this.currentId = null
        this.view = emptyView(null)
        try { this.save() }
        catch { /* The expired credentials will be rejected on the next launch as well. */ }
      } else {
        this.view = emptyView(login.account)
      }
      this.json = ''
      if (error instanceof AuthenticationError) this.updateExecutionStream()
      return message !== previousError
    }
    if (requestId !== this.requestId) return superseded()
    this.disconnected = undefined
    const selectionChanged = view.organizationId !== (this.organizations.get(login.account.id) ?? null)
    const accountChanged = !!view.account && (view.account.email !== login.account.email || view.account.uiLanguage !== login.account.uiLanguage)
    if (view.organizationId) this.organizations.set(login.account.id, view.organizationId)
    else this.organizations.delete(login.account.id)
    if (view.account) login.account = view.account
    const serialized = JSON.stringify(view)
    const changed = serialized !== this.json
    this.view = view
    this.json = serialized
    this.updateExecutionStream()
    if (selectionChanged || accountChanged) this.save()
    return changed
  }

  async selectOrganization(id: string): Promise<void> {
    const login = this.requireLogin()
    if (!this.view.organizations.some(organization => organization.id === id)) throw new Error('组织不存在或你没有访问权限。')
    this.organizations.set(login.account.id, id)
    await this.refresh()
    this.save()
  }

  async onboardingEvidence() {
    const login = this.requireLogin()
    if (!this.transport.onboardingEvidence || !this.view.supportsOnboardingRanking) throw new Error('团队服务暂未提供组织排名。')
    const evidence = await this.transport.onboardingEvidence(login.token)
    if (this.login !== login) throw new Error('当前账号已变更。')
    return evidence
  }

  async accountCommand(command: AccountCommand): Promise<AccountDeletionResult | undefined> {
    switch (command?.type) {
      case 'register':
      case 'login': {
        const login = await this.transport.authenticate(command)
        this.accounts.set(login.account.id, login)
        this.currentId = login.account.id
        break
      }
      case 'switch':
        if (!this.accounts.has(command.accountId)) throw new Error('请先登录此账号。')
        this.currentId = command.accountId
        break
      case 'logout': {
        const login = this.requireLogin()
        try { await this.transport.logout(login.token) }
        catch (error) { if (!(error instanceof AuthenticationError)) throw error }
        this.accounts.delete(login.account.id)
        this.currentId = null
        break
      }
      case 'delete': {
        const login = this.requireLogin()
        const accountId = login.account.id
        if (command.ifActorId !== accountId || !this.view.accountDeletion || !this.transport.deleteAccount) {
          throw new Error('当前账号暂不可注销。')
        }
        const deleted = await this.transport.deleteAccount(login.token, command)
        if (deleted?.accountId !== accountId || !Array.isArray(deleted.deletedOrganizationIds) ||
            deleted.deletedOrganizationIds.some(id => typeof id !== 'string')) {
          throw new Error('团队服务未确认账号注销结果。')
        }
        this.accounts.delete(accountId)
        const removedOrganizations = new Set(deleted.deletedOrganizationIds)
        for (const [memberId, organizationId] of this.organizations) {
          if (memberId === accountId || removedOrganizations.has(organizationId)) this.organizations.delete(memberId)
        }
        this.currentId = null
        this.deferredSelection = undefined
        try { await this.refreshAccountSelection() }
        catch { this.disconnected = '账号已注销。本机暂未保存新的账号列表。' }
        return deleted
      }
      default: throw new Error('账号操作无效。')
    }
    this.deferredSelection = undefined
    await this.refreshAccountSelection()
  }

  async redeemSlackSignIn(proof: SlackSignInProof, signal: AbortSignal): Promise<boolean> {
    const signIn = this.slackSignIn
    if (!signIn) throw new Error('团队服务未启用 Slack 登录。')
    const result = await signIn.redeem(proof)
    if (!result?.account || typeof result.account.id !== 'string' || !result.account.id || typeof result.account.name !== 'string' ||
      typeof result.token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(result.token) || typeof result.organizationId !== 'string' || !result.organizationId) {
      throw new Error('团队服务返回了无效的 Slack 登录结果。')
    }
    let adopted = false
    try {
      if (signal.aborted) return false
      const view = await this.transport.snapshot(result.token, result.organizationId)
      if (signal.aborted) return false
      if (view.account?.id !== result.account.id || view.organizationId !== result.organizationId) throw new Error('Slack 登录授权已变更，请重试。')
      const id = view.account.id
      const previousLogin = this.accounts.get(id), previousOrganization = this.organizations.get(id), previousId = this.currentId
      this.accounts.set(id, { account: view.account, token: result.token })
      this.organizations.set(id, result.organizationId)
      this.currentId = id
      try { this.save() } catch (error) {
        if (previousLogin) this.accounts.set(id, previousLogin)
        else this.accounts.delete(id)
        if (previousOrganization) this.organizations.set(id, previousOrganization)
        else this.organizations.delete(id)
        this.currentId = previousId
        throw error
      }
      this.requestId++
      this.view = view
      this.json = JSON.stringify(view)
      this.disconnected = undefined
      adopted = true
      return true
    } finally {
      if (!adopted) void Promise.resolve().then(() => this.transport.logout(result.token)).catch(() => undefined)
    }
  }

  private async refreshAccountSelection() {
    this.requestId++
    this.view = emptyView(this.login?.account ?? null)
    this.json = ''
    this.disconnected = undefined
    await this.refresh()
    this.save()
  }

  async command(command: WorkspaceCommand) {
    const login = this.requireLogin()
    if (command.type === 'profile.loginEmail.requestCode' || command.type === 'profile.loginEmail.confirm') {
      return this.bindLoginEmail(login, command)
    }
    if (command.type === 'profile.uiLanguage' && (command.ifActorId !== login.account.id || !this.view.supportsUiLanguage)) {
      throw new Error(login.account.uiLanguage === 'en' ? 'This account cannot change the interface language.' : '当前账号无法保存界面语言。')
    }
    const org = this.view.organizationId
    const result = await this.transport.command(login.token, org, command)
    if (command.type === 'profile.uiLanguage') {
      if (this.login !== login || !result.uiLanguage || result.uiLanguage !== command.language) {
        throw new Error(login.account.uiLanguage === 'en' ? 'The team service did not confirm the language change.' : '团队服务未确认界面语言变更。')
      }
      await this.applyAccountUpdate(login, { ...login.account, uiLanguage: result.uiLanguage },
        result.uiLanguage === 'en' ? 'Language saved. This device could not update its remembered account.' : '界面语言已保存。本机暂未更新已记住的账号。')
      return result
    }
    if (command.type === 'profile.avatar.get' || command.type === 'profile.deletionPreview' || command.type === 'spaceSkill.read') {
      if (this.login !== login || this.view.organizationId !== org) {
        throw new Error(command.type === 'spaceSkill.read' ? '空间技能的访问范围已变更。' : '个人资料的访问范围已变更。')
      }
      return result
    }
    if (command.type === 'document.open' || command.type === 'document.version' || command.type === 'document.search' || command.type === 'machine.run.open' || command.type === 'direct.page' || command.type === 'channel.page') return result
    if (command.type === 'organization.delete') {
      for (const [accountId, id] of this.organizations) if (id === command.id) this.organizations.delete(accountId)
      try { await this.refresh(); this.save() }
      catch { /* The service already committed deletion and will resolve the selection again. */ }
      return result
    }
    if (result.id && (command.type === 'organization.create' || command.type === 'organization.join')) {
      this.organizations.set(login.account.id, result.id)
    }
    await this.refresh()
    if (!this.login && (command.type === 'slack.identity.disconnect' || command.type === 'slack.identity.signin' && !command.enabled)) this.disconnected = undefined
    if (command.type === 'profile.update' || command.type === 'profile.avatar.set' || command.type === 'organization.create' || command.type === 'organization.join') this.save()
    return result
  }

  private async bindLoginEmail(login: Login, command: LoginEmailCommand): Promise<WorkspaceResult> {
    if (login.account.id !== command.ifActorId || !this.view.loginEmailBinding) {
      throw new Error('当前账号无法绑定登录邮箱。')
    }
    let result: WorkspaceResult
    try { result = await this.transport.command(login.token, this.view.organizationId, command) }
    catch (error) {
      if (this.login === login) await this.refresh().catch(() => undefined)
      throw error
    }
    if (this.login !== login) throw new Error('当前账号已变更。')
    if (command.type !== 'profile.loginEmail.confirm') {
      await this.refresh()
      return result
    }
    if (typeof result.loginEmail !== 'string' || !result.loginEmail || result.loginEmail.length > 254) {
      throw new Error('团队服务未确认邮箱绑定。请刷新个人资料。')
    }
    await this.applyAccountUpdate(login, { ...login.account, email: result.loginEmail }, '登录邮箱已绑定。本机暂未更新已记住的账号。')
    return result
  }

  private async applyAccountUpdate(login: Login, account: Account, localSaveError: string) {
    login.account = account
    this.view = { ...this.view, account, loginEmailBinding: account.email ? undefined : this.view.loginEmailBinding }
    try { await this.refresh(); this.save() }
    catch { this.disconnected = localSaveError }
  }

  async canOpenDocument(organizationId: string, documentId: string): Promise<boolean> {
    const { token } = this.requireLogin()
    const result = await this.transport.command(token, organizationId, { type: 'document.open', id: documentId })
    return result.document?.id === documentId
  }

  stageConversationAttachment(requestId: string, name: string, bytes: Uint8Array) {
    if (!this.transport.stageConversationAttachment || !this.view.supportsConversationAttachments) throw new Error('请升级团队服务以使用会话附件。')
    return this.transport.stageConversationAttachment(this.requireLogin().token, this.view.organizationId, requestId, name, bytes)
  }

  downloadConversationAttachment(conversationId: string, attachmentId: string) {
    if (!this.transport.downloadConversationAttachment || !this.view.supportsConversationAttachments) throw new Error('请升级团队服务以使用会话附件。')
    return this.transport.downloadConversationAttachment(this.requireLogin().token, this.view.organizationId, conversationId, attachmentId)
  }

  stageTaskCommentAttachment(taskId: string, name: string, bytes: Uint8Array) {
    if (!this.transport.stageTaskCommentAttachment || !this.view.supportsTaskCommentAttachments) throw new Error('请将团队服务升级到支持评论附件的版本。')
    return this.transport.stageTaskCommentAttachment(this.requireLogin().token, this.view.organizationId, taskId, name, bytes)
  }

  downloadTaskCommentAttachment(taskId: string, commentId: string, attachmentId: string) {
    if (!this.transport.downloadTaskCommentAttachment || !this.view.supportsTaskCommentAttachments) throw new Error('请将团队服务升级到支持评论附件的版本。')
    return this.transport.downloadTaskCommentAttachment(this.requireLogin().token, this.view.organizationId, taskId, commentId, attachmentId)
  }

  uploadTaskAttachment(target: TaskAttachmentTarget, name: string, bytes: Uint8Array) {
    if (!this.transport.uploadTaskAttachment || !this.view.supportsTaskAttachments) throw new Error('请将团队服务升级到支持任务附件的版本。')
    return this.transport.uploadTaskAttachment(this.requireLogin().token, this.view.organizationId, target, name, bytes)
  }

  downloadTaskAttachment(taskId: string, attachmentId: string) {
    if (!this.transport.downloadTaskAttachment || !this.view.supportsTaskAttachments) throw new Error('请将团队服务升级到支持任务附件的版本。')
    return this.transport.downloadTaskAttachment(this.requireLogin().token, this.view.organizationId, taskId, attachmentId)
  }

  downloadCrewArtifact(conversationId: string, fileId: string) {
    if (!this.transport.downloadCrewArtifact) throw new Error('此团队服务暂时无法下载小队文件。')
    return this.transport.downloadCrewArtifact(this.requireLogin().token, this.view.organizationId, conversationId, fileId)
  }

  async saveAgent(input: SaveWorkspaceAgent) {
    const { token } = this.requireLogin()
    const id = await this.transport.saveAgent(token, this.view.organizationId, input)
    await this.refresh()
    return id
  }

  beginTurn(input: BeginTurn) {
    const { token } = this.requireLogin()
    return this.transport.beginTurn(token, this.view.organizationId, input)
  }

  checkRun(conversationId: string, lease: string) {
    return this.transport.checkRun(this.requireLogin().token, conversationId, lease)
  }

  beginCrewDelegate(input: BeginCrewDelegate) {
    return this.transport.beginCrewDelegate(this.requireLogin().token, input)
  }

  finishCrewDelegate(input: FinishCrewDelegate) {
    return this.transport.finishCrewDelegate(this.requireLogin().token, input)
  }

  finishTurn(input: FinishTurn) {
    return this.transport.finishTurn(this.requireLogin().token, input)
  }

  cliRunSpaces(conversationId: string, lease: string, spaceId: string) {
    if (!this.transport.cliRunSpaces) throw new Error('团队服务尚未支持任务 CLI。')
    return this.transport.cliRunSpaces(this.requireLogin().token, conversationId, lease, spaceId)
  }

  listCliRunTasks(conversationId: string, lease: string, organizationId: string, spaceId: string, after = 0) {
    if (!this.transport.listCliRunTasks) throw new Error('团队服务尚未支持任务 CLI 查询。')
    return this.transport.listCliRunTasks(this.requireLogin().token, conversationId, lease, organizationId, spaceId, after)
  }

  async createCliRunTask(conversationId: string, lease: string, input: CliTaskCreateInput) {
    if (!this.transport.createCliRunTask) throw new Error('团队服务尚未支持任务 CLI。')
    const result = await this.transport.createCliRunTask(this.requireLogin().token, conversationId, lease, input)
    await this.refresh()
    return result
  }
}
