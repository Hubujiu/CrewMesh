import type {
  ProjectCatalog, Repository, Rule, Personal, Consent, Cleanup, Job, Connection, AzureDevOpsState,
} from './azure-devops-state.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { azureId, azureOAuthCallbackPath, azureOrganization, azureWebhookPath } from '../shared/azure-devops.js'
import type {
  AzureBoardsRuleView, AzureDevOpsCommand, AzureDevOpsView, AzureRepository, AzureRepositoryView,
} from '../shared/azure-devops.js'
import { emptyProject, taskStatusGroup } from '../shared/project.js'
import type { ProjectTask, TaskStatusGroup } from '../shared/project.js'
import { AzureDevOpsError } from './azure-devops-api.js'
import type { AzureDevOpsApi, AzureGrant, AzureIdentity, AzureWorkItem } from './azure-devops-api.js'
import { AzureDevOpsCredentials, azureStateHash } from './azure-devops-credentials.js'
import { attachAzureWorkItem, azureDescriptionHtml, azureTaskDescription, syncAzureWorkItem } from './azure-devops-state.js'
import type { AzureWebhookEvent } from './azure-devops-webhook.js'
import { integrationOrigin } from './github-job-state.js'
import { linkRepositoryTaskEvent } from './github-task-links.js'
import type { RepositoryTaskEvent } from './github-task-links.js'
import { projectConfig } from './project.js'
import type { ProjectScope } from './project.js'
import type { State, Team } from './state.js'

type Work = Job extends infer J ? J extends Job ? Omit<J, 'id' | 'targetId' | 'attempts' | 'nextAt' | 'error'> : never : never

type Active = { team: Team; connection: Connection } & (
  | { kind: 'repo'; target: Repository }
  | { kind: 'board'; target: Rule }
)

const codeEvents = ['git.pullrequest.created', 'git.pullrequest.updated', 'git.pullrequest.merged', 'git.push'] as const
const boardEvents = ['workitem.created', 'workitem.updated'] as const
const initialBacklinks = () => ({ private: true, public: false })
const taskInSpace = (tasks: ProjectTask[], spaceId: string, id: string) => tasks.find(task =>
  task.id === id && task.spaceId === spaceId && !task.archived && task.deletedAt === undefined)
const maxJobs = 2000

function requireAzure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new AzureDevOpsError(400, message)
}
function member(team: Team, actor: string) { return team.members.some(item => item.accountId === actor && item.role !== 'guest') }
function admin(team: Team, actor: string) { return team.members.some(item => item.accountId === actor && ['owner', 'admin'].includes(item.role)) }
function spaceMember(state: State, team: Team, actor: string, spaceId: string, manage = false) {
  const space = state.spaces.find(item => item.id === spaceId && item.organizationId === team.id && !item.archived)
  return !!space?.members.some(item => item.accountId === actor && item.role !== 'guest' && (!manage || item.role === 'admin'))
}
function workspaceState(team: Team): AzureDevOpsState {
  return team.azureDevOps ??= { people: [], consents: [], cleanup: [] }
}
function consentContext(team: Team, consent: Consent) {
  return JSON.stringify(['azure-consent', team.id, consent.accountId, consent.organization, consent.hash])
}
function personalContext(team: Team, account: Personal) {
  return JSON.stringify(['azure-personal', team.id, account.accountId, account.organization, account.grantId])
}
function webhookContext(team: Team, connection: Connection, id: string) {
  return JSON.stringify(['azure-webhook', team.id, connection.id, id])
}
function repoView(data: Repository): AzureRepositoryView {
  const { ownerId: _owner, secret: _secret, hooks: _hooks, ...view } = data
  return view
}
function ruleView(data: Rule): AzureBoardsRuleView {
  const { ownerId: _owner, secret: _secret, hooks: _hooks, links: _links, startsAt: _starts, exportType: _type, ...view } = data
  return view
}
function queued(connection: Connection, targetId: string, work: Work) {
  requireAzure(connection.jobs.length < maxJobs, 'Azure 同步队列已满，请稍后重试。')
  connection.jobs.push({ ...work, id: randomUUID(), targetId, attempts: 0, nextAt: Date.now() })
}

const remoteCategories: Record<TaskStatusGroup, string[]> = {
  triage: ['Proposed'], backlog: ['Proposed'], todo: ['Proposed'], doing: ['InProgress', 'Resolved'],
  done: ['Completed'], canceled: ['Removed', 'Completed'], duplicate: ['Removed', 'Completed'],
}
function stateForTask(states: { name: string; category: string }[], group: TaskStatusGroup, current?: string) {
  const categories = remoteCategories[group].map(category => category.toLowerCase())
  if (states.some(state => state.name === current && categories.includes(state.category.toLowerCase()))) return current
  for (const category of categories) {
    const state = states.find(item => item.category.toLowerCase() === category)
    if (state) return state.name
  }
}

const visibleText = (value: string, limit: number) => value.replaceAll('\0', '').slice(0, limit)

export class AzureDevOpsIntegration {
  private readonly origin?: string
  private readonly credentials: AzureDevOpsCredentials
  private readonly changing = new Set<string>()
  private readonly access = new Map<string, AzureGrant>()
  private busy = false

  constructor(private readonly api: AzureDevOpsApi, options: { publicUrl?: string; tokenKey?: string }, private readonly workspace: {
    read: () => State
    write: <T>(update: (state: State) => T) => T
    scope: (state: State, team: Team, actor: string) => ProjectScope
  }) {
    this.origin = integrationOrigin(options.publicUrl)
    this.credentials = new AzureDevOpsCredentials(api, options.tokenKey)
  }

  view(state: State, team: Team, actor: string): AzureDevOpsView {
    const azure = team.azureDevOps, connection = azure?.connection
    const personal = member(team, actor) && azure?.people.find(item =>
      item.accountId === actor && (!connection || item.organization === connection.organization))
    const consent = member(team, actor) && azure?.consents.find(item => item.accountId === actor && item.expiresAt > Date.now())
    const settingsAdmin = admin(team, actor)
    return {
      configured: this.credentials.configured,
      routable: !!this.origin,
      organization: member(team, actor) ? connection?.organization : undefined,
      personal: personal ? { organization: personal.organization, id: personal.id, name: personal.name } : undefined,
      personalAuthorization: consent ? consent.status === 'failed' ? 'failed' : 'pending' : undefined,
      projects: settingsAdmin ? connection?.projects ?? [] : [],
      repositories: settingsAdmin ? connection?.repositories ?? [] : [],
      enabledRepositories: settingsAdmin ? connection?.enabledRepositories.filter(item => spaceMember(state, team, actor, item.spaceId)).map(repoView) ?? [] : [],
      rules: settingsAdmin ? connection?.rules.filter(item => spaceMember(state, team, actor, item.spaceId)).map(ruleView) ?? [] : [],
      linkPullRequests: connection?.linkPullRequests ?? true,
      linkCommits: connection?.linkCommits ?? false,
      pullRequestBacklinks: settingsAdmin ? connection?.pullRequestBacklinks ?? initialBacklinks() : initialBacklinks(),
    }
  }

  private team(state: State, id: string, actor: string, manage = true) {
    const team = state.teams.find(item => item.id === id)
    requireAzure(team && (manage ? admin(team, actor) : member(team, actor)),
      manage ? '只有组织管理员可以管理 Azure Repos。' : '只有组织成员可以连接个人 Azure 账户。')
    return team
  }

  private async catalog(organization: string, token: string): Promise<ProjectCatalog> {
    const projects = (await this.api.projects(organization, token)).map(project => ({ ...project, id: project.id.toLowerCase() }))
    const repositories: AzureRepository[] = []
    for (let offset = 0; offset < projects.length; offset += 6) {
      const batch = await Promise.all(projects.slice(offset, offset + 6).map(async project => {
        try { return await this.api.repositories(organization, token, project.id) }
        catch (error) {
          if (error instanceof AzureDevOpsError && [403, 404].includes(error.status)) return []
          throw error
        }
      }))
      for (const repository of batch.flat()) repositories.push({ ...repository, id: repository.id.toLowerCase(), projectId: repository.projectId.toLowerCase() })
    }
    return { projects, repositories }
  }

  private async cleanupHooks(teamId: string, organization: string, hooks: string[], token?: string) {
    const credential = token ?? await this.credentials.applicationToken().catch(() => undefined)
    const remaining: string[] = []
    for (const hook of hooks) {
      if (!credential) { remaining.push(hook); continue }
      try { await this.api.deleteHook(organization, credential, hook) }
      catch { remaining.push(hook) }
    }
    if (remaining.length) this.workspace.write(state => {
      const team = state.teams.find(item => item.id === teamId)
      if (team) workspaceState(team).cleanup.push({ organization, hooks: remaining, nextAt: Date.now() + 10_000, attempts: 0 })
    })
    return remaining.length
  }

  private async provision<T>(team: Team, connection: Connection, projectId: string, repositoryId: string | undefined,
      save: (credentials: { id: string; secret: string; hooks: string[] }) => T) {
    requireAzure(this.origin, '请先配置团队服务的公网 HTTPS 地址。')
    const token = await this.credentials.applicationToken()
    const id = randomUUID(), secret = randomBytes(32).toString('base64url'), hooks: string[] = []
    try {
      for (const eventType of repositoryId ? codeEvents : boardEvents) {
        hooks.push(await this.api.createHook(connection.organization, token, { eventType, projectId, repositoryId, url: this.origin + azureWebhookPath + id, secret }))
      }
      return save({ id, secret: this.credentials.seal(secret, webhookContext(team, connection, id)), hooks })
    } catch (error) {
      if (hooks.length) await this.cleanupHooks(team.id, connection.organization, hooks, token)
      throw error
    }
  }

  async command(teamId: string, actor: string, command: AzureDevOpsCommand) {
    const state = this.workspace.read()
    const personal = command.type === 'azure.startPersonal' || command.type === 'azure.unlinkPersonal'
    const team = this.team(state, teamId, actor, !personal)
    const current = team.azureDevOps?.connection
    if (command.type === 'azure.startPersonal') return this.startPersonal(team, actor, command.organization)
    if (command.type === 'azure.unlinkPersonal') return this.workspace.write(next => {
      const azure = workspaceState(this.team(next, teamId, actor, false))
      for (const item of azure.people) if (item.accountId === actor) this.access.delete(item.grantId)
      azure.people = azure.people.filter(item => item.accountId !== actor)
      azure.consents = azure.consents.filter(item => item.accountId !== actor)
      return {}
    })
    requireAzure(!this.changing.has(teamId), '正在处理 Azure Repos 设置，请稍候。')
    this.changing.add(teamId)
    const mutate = <T>(update: (next: State, team: Team, azure: AzureDevOpsState) => T) => this.workspace.write(next => {
      const live = this.team(next, teamId, actor)
      const azure = workspaceState(live)
      requireAzure(azure.connection?.id === current?.id, 'Azure 连接已变更，请刷新设置。')
      return update(next, live, azure)
    })
    try {
      if (command.type === 'azure.connect') {
        const organization = azureOrganization(command.organization)
        requireAzure(organization && (!current || current.organization === organization), '请输入 Azure DevOps 组织名称，切换组织前请断开当前连接。')
        const token = await this.credentials.applicationToken()
        await this.api.identity(organization, token)
        const catalog = await this.catalog(organization, token)
        return mutate((_next, _team, azure) => {
          if (azure.connection) Object.assign(azure.connection, catalog, { ownerId: actor })
          else azure.connection = { id: randomUUID(), ownerId: actor, organization, ...catalog, enabledRepositories: [], rules: [],
            linkPullRequests: true, linkCommits: false, pullRequestBacklinks: initialBacklinks(), jobs: [], recentDeliveries: [] }
          return {}
        })
      }
      requireAzure(current, '请先绑定 Azure DevOps 组织。')
      if (command.type === 'azure.disconnect') {
        mutate((_next, _team, azure) => { delete azure.connection })
        const hooks = [...current.enabledRepositories, ...current.rules].flatMap(item => item.hooks)
        return { azureCleanup: await this.cleanupHooks(teamId, current.organization, hooks) }
      }
      if (command.type === 'azure.refresh') {
        const catalog = await this.catalog(current.organization, await this.credentials.applicationToken())
        return mutate((_next, _team, azure) => { Object.assign(azure.connection!, catalog); return {} })
      }
      if (command.type === 'azure.linkOptions' || command.type === 'azure.backlinks') {
        return mutate((_next, _team, azure) => {
          if (command.type === 'azure.linkOptions') {
            requireAzure(typeof command.pullRequests === 'boolean' && typeof command.commits === 'boolean', '请选择有效的代码关联选项。')
            azure.connection!.linkPullRequests = command.pullRequests
            azure.connection!.linkCommits = command.commits
          } else {
            requireAzure(typeof command.private === 'boolean' && typeof command.public === 'boolean', '请选择有效的回链范围。')
            azure.connection!.pullRequestBacklinks = { private: command.private, public: command.public }
          }
          return {}
        })
      }
      if (command.type === 'azure.enableRepository') {
        const repository = current.repositories.find(item => item.id === command.repositoryId)
        requireAzure(repository && spaceMember(state, team, actor, command.spaceId, true), '请选择可访问的仓库和你管理的空间。')
        requireAzure(!current.enabledRepositories.some(item => item.repositoryId === repository.id), '此 Azure 仓库已启用。')
        return await this.provision(team, current, repository.projectId, repository.id, credentials =>
          mutate((next, live, azure) => {
            requireAzure(spaceMember(next, live, actor, command.spaceId, true), '空间权限已变更。')
            azure.connection!.enabledRepositories.push({ ...credentials, repositoryId: repository.id, projectId: repository.projectId,
              ownerId: actor, spaceId: command.spaceId })
            return { id: credentials.id }
          }))
      }
      if (command.type === 'azure.disableRepository' || command.type === 'azure.removeRule') {
        const removed = mutate((next, live, azure) => {
          const connection = azure.connection!
          const targets = command.type === 'azure.disableRepository' ? connection.enabledRepositories : connection.rules
          const index = targets.findIndex(item => item.id === command.id && spaceMember(next, live, actor, item.spaceId, true))
          requireAzure(index >= 0, '同步目标不存在或没有管理权限。')
          const [target] = targets.splice(index, 1)
          connection.jobs = connection.jobs.filter(job => job.targetId !== target.id)
          return target
        })
        return { azureCleanup: await this.cleanupHooks(teamId, current.organization, removed.hooks) }
      }
      if (command.type === 'azure.saveRule') {
        const project = current.projects.find(item => item.id === command.projectId)
        requireAzure(project && spaceMember(state, team, actor, command.spaceId, true), '请选择可访问的 Azure 项目和你管理的空间。')
        requireAzure(typeof command.importHistory === 'boolean' && typeof command.exportTasks === 'boolean', '工作项同步选项无效。')
        const prior = command.id === undefined ? undefined : current.rules.find(item => item.id === command.id)
        requireAzure(command.id === undefined || prior && prior.projectId === project.id && prior.spaceId === command.spaceId,
          '更换项目或空间时请新建工作项同步。')
        requireAzure(!current.rules.some(item => item.projectId === project.id && item.id !== command.id), '此 Azure Boards 项目已有同步空间。')
        let exportType: string | undefined
        if (command.exportTasks) {
          const token = await this.credentials.applicationToken()
          const remote = await this.api.project(current.organization, token, project.id)
          requireAzure(remote.visibility === 'private', '任务写回仅可用于私有 Azure Boards 项目。')
          const types = await this.api.workItemTypes(current.organization, token, project.id)
          exportType = ['Task', 'Issue', 'User Story', 'Product Backlog Item'].find(name => types.some(item => item.name === name))
          requireAzure(exportType, '项目缺少可创建的工作项类型。')
        }
        const save = (credentials: { id: string; secret: string; hooks: string[] }) => mutate((next, live, azure) => {
          requireAzure(spaceMember(next, live, actor, command.spaceId, true), '空间权限已变更。')
          const connection = azure.connection!
          requireAzure(!command.exportTasks || !connection.rules.some(item => item.exportTasks && item.spaceId === command.spaceId && item.id !== command.id),
            '同一空间只能启用一条 Azure Boards 写回规则。')
          const existing = connection.rules.find(item => item.id === credentials.id)
          const rule: Rule = existing ?? { ...credentials, projectId: project.id, spaceId: command.spaceId, ownerId: actor,
            exportTasks: false, history: 'idle', startsAt: Date.now(), links: [] }
          rule.ownerId = actor
          rule.exportTasks = command.exportTasks
          rule.exportType = exportType
          if (!rule.exportTasks) connection.jobs = connection.jobs.filter(job => job.targetId !== rule.id || job.kind !== 'export')
          if (!existing) connection.rules.push(rule)
          if (command.importHistory) this.queueHistory(connection, rule)
          return { id: rule.id }
        })
        return prior ? save(prior) : await this.provision(team, current, project.id, undefined, save)
      }
      return mutate((next, live, azure) => {
        const connection = azure.connection!
        const target = [...connection.rules, ...connection.enabledRepositories].find(item => item.id === command.id)
        requireAzure(target && spaceMember(next, live, actor, target.spaceId, true), '同步目标不存在或没有管理权限。')
        if (command.type === 'azure.importHistory') {
          requireAzure('history' in target, '请选择工作项同步链路。')
          this.queueHistory(connection, target)
        } else {
          for (const job of connection.jobs) if (job.targetId === target.id && job.error) {
            job.attempts = 0; job.error = undefined; job.nextAt = Date.now()
            if (job.kind === 'history' && 'history' in target) target.history = 'queued'
          }
          target.syncError = undefined
        }
        return {}
      })
    } finally {
      this.changing.delete(teamId)
    }
  }

  private startPersonal(team: Team, actor: string, input: string) {
    const organization = azureOrganization(input)
    const connection = team.azureDevOps?.connection
    requireAzure(organization && (!connection || organization === connection.organization), '请输入当前连接的 Azure DevOps 组织名称。')
    requireAzure(this.origin && this.credentials.configured, '请配置 Azure 应用、凭据加密密钥和公网 HTTPS 回调地址。')
    const nonce = randomBytes(32).toString('base64url'), verifier = randomBytes(48).toString('base64url')
    const consent: Consent = { accountId: actor, organization, hash: azureStateHash(nonce), verifier: '', expiresAt: Date.now() + 10 * 60_000, status: 'pending' }
    consent.verifier = this.credentials.seal(verifier, consentContext(team, consent))
    const azureAuthorizationUrl = this.api.authorizationUrl(this.origin + azureOAuthCallbackPath, nonce, azureStateHash(verifier))
    return this.workspace.write(state => {
      const live = this.team(state, team.id, actor, false)
      const azure = workspaceState(live)
      requireAzure(!azure.connection || azure.connection.organization === organization, 'Azure 连接已变更，请重新关联。')
      azure.consents = azure.consents.filter(item => item.accountId !== actor && item.expiresAt > Date.now())
      azure.consents.push(consent)
      return { azureAuthorizationUrl }
    })
  }

  async completePersonal(params: URLSearchParams) {
    const nonce = params.get('state') ?? '', code = params.get('code') ?? ''
    if (!this.origin || !this.credentials.configured || !/^[a-z0-9_-]{43}$/i.test(nonce)) return false
    const hash = azureStateHash(nonce)
    const matches = (consent: Consent) => consent.hash === hash && consent.status === 'pending' && consent.expiresAt > Date.now()
    if (!this.workspace.read().teams.some(team => team.azureDevOps?.consents.some(matches))) return false
    const context = this.workspace.write(state => {
      for (const team of state.teams) {
        const consent = team.azureDevOps?.consents.find(matches)
        if (!consent || !member(team, consent.accountId)) continue
        consent.status = 'exchanging'
        return { team, consent }
      }
    })
    if (!context) return false
    const { team, consent } = context
    const finish = <T>(update: (live: Team, azure: AzureDevOpsState, consent: Consent) => T) => this.workspace.write(state => {
      const live = state.teams.find(item => item.id === team.id)
      const azure = live?.azureDevOps
      const attempt = azure?.consents.find(item => item.hash === hash && item.status === 'exchanging' && item.expiresAt > Date.now())
      if (!live || !azure || !attempt || !member(live, attempt.accountId)) return
      return update(live, azure, attempt)
    })
    try {
      requireAzure(!params.has('error') && code.length > 0 && code.length <= 8192 && !/[\r\n\0]/.test(code), 'Microsoft 未完成账户授权。')
      const verifier = this.credentials.open(consent.verifier, consentContext(team, consent))
      const grant = await this.api.exchangeCode(this.origin + azureOAuthCallbackPath, code, verifier)
      requireAzure(grant.refreshToken, 'Microsoft 未提供续期令牌，请检查委派权限。')
      const identity = await this.api.identity(consent.organization, grant.accessToken)
      return !!finish((live, azure, attempt) => {
        requireAzure(!azure.connection || azure.connection.organization === attempt.organization, 'Azure 组织已变更。')
        const id = identity.id.toLowerCase()
        requireAzure(!azure.people.some(item => item.id === id && item.organization === attempt.organization &&
          item.accountId !== attempt.accountId && member(live, item.accountId)), '该 Azure 账户已关联组织中的另一位成员。')
        const record: Personal = { ...identity, id, organization: attempt.organization, accountId: attempt.accountId, grantId: randomUUID(), refreshToken: '' }
        record.refreshToken = this.credentials.seal(grant.refreshToken, personalContext(live, record))
        for (const item of azure.people) if (item.accountId === record.accountId) this.access.delete(item.grantId)
        azure.people = [...azure.people.filter(item => item.accountId !== record.accountId), record]
        azure.consents = azure.consents.filter(item => item.hash !== hash)
        this.access.set(record.grantId, grant)
        return true
      })
    } catch {
      finish((_live, _azure, attempt) => { attempt.status = 'failed'; attempt.verifier = '' })
      return false
    }
  }

  private active(state: State, id: string): Active | undefined {
    for (const team of state.teams) {
      const connection = team.azureDevOps?.connection
      if (!connection || !admin(team, connection.ownerId)) continue
      const repo = connection.enabledRepositories.find(item => item.id === id)
      const board = connection.rules.find(item => item.id === id)
      const target = repo ?? board
      if (!target || !admin(team, target.ownerId) || !spaceMember(state, team, target.ownerId, target.spaceId, true)) continue
      if (repo) return { team, connection, kind: 'repo', target: repo }
      if (board) return { team, connection, kind: 'board', target: board }
    }
  }

  webhookSecret(id: string) {
    if (!this.origin || !this.credentials.configured || !azureId(id)) return
    const active = this.active(this.workspace.read(), id)
    if (!active) return
    try { return this.credentials.open(active.target.secret, webhookContext(active.team, active.connection, id)) }
    catch { return }
  }

  async ingest(id: string, event: AzureWebhookEvent) {
    if (!this.credentials.configured || !this.origin) return 0
    return this.workspace.write(state => {
      const active = this.active(state, id)
      if (!active || active.target.projectId !== event.projectId) return 0
      const { connection, target } = active
      if (active.kind === 'board') { if (event.kind !== 'workItem') return 0 }
      else {
        if (event.kind === 'workItem' || event.repositoryId !== active.target.repositoryId) return 0
        if (event.kind === 'push' ? !connection.linkCommits : !connection.linkPullRequests) return 0
      }
      const delivery = id + ':' + event.deliveryId
      if (connection.recentDeliveries.includes(delivery) ||
          connection.jobs.some(job => job.targetId === id && job.kind === 'delivery' && job.event.deliveryId === event.deliveryId)) return 0
      queued(connection, id, { kind: 'delivery', event })
      connection.recentDeliveries = [...connection.recentDeliveries.slice(-1023), delivery]
      target.lastDeliveryAt = Date.now()
      return 1
    })
  }

  private queueHistory(connection: Connection, rule: Rule) {
    connection.jobs = connection.jobs.filter(item => item.targetId !== rule.id || item.kind !== 'history')
    rule.history = 'queued'
    rule.syncError = undefined
    queued(connection, rule.id, { kind: 'history', cursor: 0 })
  }

  queue(previous: State, current: State, actor?: string) {
    if (!actor || !this.origin || !this.credentials.configured || !current.project) return
    const connections = current.teams.flatMap(team => {
      const connection = team.azureDevOps?.connection
      return connection && member(team, actor) && admin(team, connection.ownerId) && connection.rules.some(rule => rule.exportTasks)
        ? [{ team, connection }] : []
    })
    if (!connections.length) return
    const old = new Map(previous.project?.tasks.map(item => [item.id, item]))
    const changed = current.project.tasks.filter(task => {
      if (task.archived || task.deletedAt !== undefined) return false
      const before = old.get(task.id)
      return !before || before.title !== task.title || before.description !== task.description || before.status !== task.status
    })
    for (const { team, connection } of connections) for (const rule of connection.rules) {
      if (!rule.exportTasks || !admin(team, rule.ownerId) || !spaceMember(current, team, rule.ownerId, rule.spaceId, true) ||
          !spaceMember(current, team, actor, rule.spaceId)) continue
      for (const task of changed) {
        if (task.spaceId !== rule.spaceId) continue
        const link = rule.links.find(item => item.taskId === task.id)
        if (!link && (task.external || task.githubIssue || task.createdAt < rule.startsAt)) continue
        const prior = connection.jobs.find(job => job.kind === 'export' && job.targetId === rule.id && job.taskId === task.id)
        if (prior?.kind === 'export') {
          if (task.updatedAt > prior.revision) Object.assign(prior, { revision: task.updatedAt, actorId: actor, attempts: 0, nextAt: Date.now(), error: undefined })
        } else if (connection.jobs.length < maxJobs) {
          queued(connection, rule.id, { kind: 'export', taskId: task.id, revision: task.updatedAt, tag: 'crewmesh-' + randomBytes(16).toString('hex'), actorId: actor })
        } else rule.syncError = 'Azure 同步队列已满。请稍后编辑任务重试。'
      }
    }
  }

  private memberId(state: State, active: Active, identity: AzureIdentity | undefined) {
    if (!identity) return
    const member = active.team.azureDevOps?.people.find(item =>
      item.organization === active.connection.organization && item.id === identity.id.toLowerCase())
    return member && spaceMember(state, active.team, member.accountId, active.target.spaceId) ? member.accountId : undefined
  }

  private updateItem(state: State, active: Extract<Active, { kind: 'board' }>, item: AzureWorkItem, category: string | undefined, history = false) {
    const pending = active.connection.jobs.find(job => job.kind === 'export' && job.targetId === active.target.id &&
      (item.tags?.includes(job.tag) || active.target.links.some(link => link.itemId === item.id && link.taskId === job.taskId)))
    const project = state.project ??= emptyProject()
    syncAzureWorkItem(project, this.workspace.scope(state, active.team, active.target.ownerId), active.connection.organization,
      active.target, item, category, { history, preserveTaskId: pending?.kind === 'export' ? pending.taskId : undefined,
        authorId: this.memberId(state, active, item.author), assigneeId: this.memberId(state, active, item.assignedTo) })
  }

  private async states(active: Active, token: string, items: AzureWorkItem[]) {
    const types = [...new Set(items.map(item => item.type))]
    const states = new Map<string, { name: string; category: string }[]>()
    for (let offset = 0; offset < types.length; offset += 5) {
      await Promise.all(types.slice(offset, offset + 5).map(async type => {
        states.set(type, await this.api.workItemStates(active.connection.organization, token, active.target.projectId, type))
      }))
    }
    return (item: AzureWorkItem) => states.get(item.type)?.find(state => state.name === item.state)?.category
  }

  private async readCode(active: Extract<Active, { kind: 'repo' }>, event: Exclude<AzureWebhookEvent, { kind: 'workItem' }>, token: string) {
    const { connection, target } = active
    const project = await this.api.project(connection.organization, token, target.projectId)
    const repository = connection.repositories.find(item => item.id === target.repositoryId && item.projectId === target.projectId)
    if (!repository) return
    const base = ['https://dev.azure.com', connection.organization, encodeURIComponent(project.name), '_git', encodeURIComponent(repository.name)].join('/')
    const repositoryKey = project.name + '/' + repository.name
    const observedAt = Date.now()
    if (event.kind === 'pullRequest') {
      if (!connection.linkPullRequests) return
      const pull = await this.api.pullRequest(connection.organization, token, target.projectId, target.repositoryId, event.id)
      const state = pull.status === 'completed' ? 'merged' : pull.status === 'abandoned' ? 'closed' : pull.status === 'active' ? pull.draft ? 'draft' : 'open' : undefined
      if (!state) return
      const title = visibleText(pull.title, 2048)
      const text = [title, visibleText(pull.description, 60_000), visibleText(pull.sourceRefName ?? '', 1024)].join('\n')
      const item = { id: String(pull.id), title, state, text, observedAt, url: base + '/pullrequest/' + pull.id } as const
      return { event: { kind: 'pull_request', repository: repositoryKey, items: [item] } as RepositoryTaskEvent, identity: pull.author, visibility: project.visibility }
    }
    if (!connection.linkCommits) return
    const push = await this.api.push(connection.organization, token, target.projectId, target.repositoryId, event.pushId)
    const items = push.commits.map(commit => {
      const message = visibleText(commit.comment, 60_000)
      return { id: commit.id, title: message.split('\n')[0].slice(0, 2048) || commit.id.slice(0, 7), text: message,
        observedAt: push.date ?? observedAt, url: base + '/commit/' + commit.id }
    })
    return { event: { kind: 'commit', repository: repositoryKey, items } as RepositoryTaskEvent, identity: push.pushedBy, visibility: project.visibility }
  }

  private liveJob(job: Job, state = this.workspace.read()) {
    const active = this.active(state, job.targetId)
    const current = active?.connection.jobs.find(item => item.id === job.id)
    return active && current ? { active, current } : undefined
  }

  private async personalToken(active: Active, accountId: string) {
    const account = active.team.azureDevOps?.people.find(item => item.accountId === accountId && item.organization === active.connection.organization)
    if (!account) return
    const state = this.workspace.read()
    const team = state.teams.find(item => item.id === active.team.id)
    if (!team?.azureDevOps?.people.some(item => item.grantId === account.grantId) || !spaceMember(state, team, accountId, active.target.spaceId)) return
    const cached = this.access.get(account.grantId)
    if (cached && cached.expiresAt - 30_000 > Date.now()) return cached.accessToken
    try {
      const refresh = this.credentials.open(account.refreshToken, personalContext(team, account))
      const grant = await this.api.refresh(refresh)
      return this.workspace.write(next => {
        const live = next.teams.find(item => item.id === team.id)
        const record = live?.azureDevOps?.people.find(item => item.grantId === account.grantId)
        if (!live || !record || !spaceMember(next, live, accountId, active.target.spaceId)) return
        if (grant.refreshToken) record.refreshToken = this.credentials.seal(grant.refreshToken, personalContext(live, record))
        this.access.set(account.grantId, grant)
        return grant.accessToken
      })
    } catch (error) {
      if (!(error instanceof AzureDevOpsError && [400, 401, 403].includes(error.status))) throw error
    }
  }

  private async exportTask(active: Extract<Active, { kind: 'board' }>, job: Extract<Job, { kind: 'export' }>, token: string) {
    const { connection, target, team } = active
    const state = this.workspace.read()
    const project = state.project, task = project && taskInSpace(project.tasks, target.spaceId, job.taskId)
    if (!project || !task || !target.exportTasks || !target.exportType || !spaceMember(state, team, job.actorId, target.spaceId)) return
    const { organization } = connection
    const remote = await this.api.project(organization, token, target.projectId)
    requireAzure(remote.visibility === 'private', 'Azure Boards 项目已公开，写回已暂停。')
    const initial = target.links.find(item => item.taskId === task.id)
    if (!initial && (task.githubIssue || task.external)) return
    let item = initial ? await this.api.workItem(organization, token, target.projectId, initial.itemId) : undefined
    if (!item && job.attempted) {
      const matches = await this.api.findWorkItemByTag(organization, token, target.projectId, job.tag)
      requireAzure(matches.length <= 1, '远端存在重复关联，请核对后重试。')
      item = matches[0]
    }
    const type = item?.type ?? target.exportType
    const states = await this.api.workItemStates(organization, token, target.projectId, type)
    const stateName = stateForTask(states, taskStatusGroup(task, projectConfig(project, task.spaceId)), item?.state)
    const input = { title: task.title, description: azureDescriptionHtml(task.description), state: stateName }
    const canWrite = () => {
      const latestState = this.workspace.read(), live = this.liveJob(job, latestState)
      return !!(live?.active.kind === 'board' && live.active.target.exportTasks && live.current.kind === 'export' &&
        live.current.revision === job.revision && spaceMember(latestState, live.active.team, job.actorId, live.active.target.spaceId) &&
        taskInSpace(latestState.project?.tasks ?? [], live.active.target.spaceId, task.id))
    }
    if (!canWrite()) return
    if (!item) {
      this.workspace.write(next => {
        const live = this.liveJob(job, next)
        if (live?.current.kind === 'export') live.current.attempted = true
      })
      const personal = await this.personalToken(active, task.creatorId)
      if (!canWrite()) return
      const create = (credential: string) => this.api.createWorkItem(organization, credential, target.projectId, { ...input, type, tag: job.tag })
      if (personal) {
        try { item = await create(personal) }
        catch (error) { if (!(error instanceof AzureDevOpsError && [401, 403].includes(error.status))) throw error }
      }
      if (!item && canWrite()) item = await create(token)
    } else if (item.title !== task.title || azureTaskDescription(item.description) !== task.description || stateName !== undefined && item.state !== stateName) {
      item = await this.api.updateWorkItem(organization, token, target.projectId, item.id, item.rev, input)
    }
    const saved = item
    if (!saved) return
    return (next: State, live: Active) => {
      if (live.kind !== 'board') return
      const task = taskInSpace(next.project?.tasks ?? [], live.target.spaceId, job.taskId)
      if (task) {
        const record = attachAzureWorkItem(organization, live.target.links, task, saved)
        record.revision = Math.max(record.revision, saved.rev)
      }
    }
  }

  private async run(active: Active, job: Job, token: string): Promise<((state: State, live: Active, current: Job) => boolean | void) | undefined> {
    const { connection, target } = active
    const { organization } = connection
    if (active.kind === 'board') {
      if (job.kind === 'export') return this.exportTask(active, job, token)
      if (job.kind === 'history') {
        const batch = await this.api.workItems(organization, token, target.projectId, job.cursor)
        const category = await this.states(active, token, batch.values)
        return (state, live, current) => {
          if (live.kind !== 'board' || current.kind !== 'history') return
          for (const item of batch.values) this.updateItem(state, live, item, category(item), true)
          if (batch.next && batch.next > job.cursor) { current.cursor = batch.next; current.nextAt = Date.now(); return false }
          live.target.history = 'complete'
        }
      }
      if (job.kind === 'delivery' && job.event.kind === 'workItem') {
        let item: AzureWorkItem
        try { item = await this.api.workItem(organization, token, target.projectId, job.event.id) }
        catch (error) { if (error instanceof AzureDevOpsError && error.status === 404) return; throw error }
        const category = await this.states(active, token, [item])
        return (state, live) => { if (live.kind === 'board') this.updateItem(state, live, item, category(item)) }
      }
      return
    }
    if (job.kind === 'delivery' && job.event.kind !== 'workItem') {
      const code = await this.readCode(active, job.event, token)
      if (!code) return
      return (state, live) => {
        if (live.kind !== 'repo' || !state.project) return
        const pulls = code.event.kind === 'pull_request'
        if (pulls ? !live.connection.linkPullRequests : !live.connection.linkCommits) return
        const id = this.memberId(state, live, code.identity)
        const authorName = id ? state.users.find(item => item.id === id)?.name : undefined
        const event = { ...code.event, items: code.event.items.map(item => ({ ...item, authorName })) }
        const links = linkRepositoryTaskEvent(state.project.tasks, [live.target.spaceId], event, 'azureLinks', organization)
        if (pulls && live.connection.pullRequestBacklinks[code.visibility]) for (const { task, link } of links) {
          const pullId = Number(link.id)
          if (!live.connection.jobs.some(item => item.kind === 'backlink' && item.targetId === live.target.id &&
            item.pullId === pullId && item.taskId === task.id)) queued(live.connection, live.target.id, { kind: 'backlink', taskId: task.id, pullId })
        }
      }
    }
    if (job.kind === 'backlink') {
      const task = taskInSpace(this.workspace.read().project?.tasks ?? [], target.spaceId, job.taskId)
      if (!task || !this.origin) return
      const project = await this.api.project(organization, token, target.projectId)
      if (!connection.pullRequestBacklinks[project.visibility]) return
      const repositoryId = active.target.repositoryId
      const marker = '<!-- crewmesh-azure-pr:' + task.id + ' -->'
      const url = this.origin + '/task/' + task.id + '?organization=' + active.team.id
      const threads = await this.api.threads(organization, token, target.projectId, repositoryId, job.pullId)
      if (threads.some(thread => !thread.deleted && thread.comments.some(comment => comment.body.includes(marker) || comment.body.includes(url)))) return
      const state = this.workspace.read()
      const live = this.liveJob(job, state)
      if (live?.active.kind === 'repo' && live.active.connection.linkPullRequests && live.active.connection.pullRequestBacklinks[project.visibility] &&
          taskInSpace(state.project?.tasks ?? [], live.active.target.spaceId, task.id)) {
        await this.api.createThread(organization, token, target.projectId, repositoryId, job.pullId, 'CrewMesh 任务 [' + task.key + '](' + url + ') ' + marker)
      }
    }
  }

  private async runCleanup(team: Team, cleanup: Cleanup) {
    const token = await this.credentials.applicationToken()
    const remaining: string[] = []
    for (const hook of cleanup.hooks) {
      try { await this.api.deleteHook(cleanup.organization, token, hook) }
      catch { remaining.push(hook) }
    }
    this.workspace.write(state => {
      const jobs = state.teams.find(item => item.id === team.id)?.azureDevOps?.cleanup
      const index = jobs?.findIndex(item => item.organization === cleanup.organization && item.nextAt === cleanup.nextAt && item.hooks[0] === cleanup.hooks[0]) ?? -1
      if (!jobs || index < 0) return
      if (!remaining.length) jobs.splice(index, 1)
      else jobs[index] = { ...cleanup, hooks: remaining, attempts: cleanup.attempts + 1, nextAt: Date.now() + Math.min(3_600_000, 10_000 * 2 ** Math.min(cleanup.attempts, 10)) }
    })
  }

  async process() {
    if (this.busy || !this.credentials.configured) return
    const state = this.workspace.read(), now = Date.now()
    for (const [id, grant] of this.access) if (grant.expiresAt <= now) this.access.delete(id)
    const job = state.teams.flatMap(team => team.azureDevOps?.connection?.jobs ?? []).filter(item => item.nextAt <= now).sort((a, b) => a.nextAt - b.nextAt)[0]
    const cleanupTeam = !job ? state.teams.find(team => team.azureDevOps?.cleanup.some(item => item.nextAt <= now)) : undefined
    const cleanup = cleanupTeam?.azureDevOps?.cleanup.find(item => item.nextAt <= now)
    if (!job && !cleanup) return
    this.busy = true
    try {
      if (cleanupTeam && cleanup) { await this.runCleanup(cleanupTeam, cleanup); return }
      if (!job) return
      const active = this.active(state, job.targetId)
      if (!active) {
        this.workspace.write(next => {
          for (const team of next.teams) {
            const connection = team.azureDevOps?.connection
            if (connection) connection.jobs = connection.jobs.filter(item => item.id !== job.id)
          }
        })
        return
      }
      try {
        const apply = await this.run(active, job, await this.credentials.applicationToken())
        this.workspace.write(next => {
          const live = this.liveJob(job, next)
          if (!live) return
          const done = apply?.(next, live.active, live.current)
          const { connection, target } = live.active
          const superseded = job.kind === 'export' && live.current.kind === 'export' && live.current.revision > job.revision
          if (done !== false && !superseded) connection.jobs = connection.jobs.filter(item => item.id !== job.id)
          if (!connection.jobs.some(item => item.targetId === target.id && item.error)) target.syncError = undefined
        })
      } catch (error) {
        this.workspace.write(next => {
          const live = this.liveJob(job, next)
          if (!live) return
          const { current } = live
          if (job.kind === 'export' && current.kind === 'export' && current.revision > job.revision) return
          current.attempts++
          current.error = error instanceof AzureDevOpsError ? error.message : 'Azure 同步失败，请稍后重试。'
          const permanent = current.attempts >= 5 || error instanceof AzureDevOpsError && [400, 401, 403, 404].includes(error.status)
          current.nextAt = permanent ? Number.MAX_SAFE_INTEGER : Date.now() + 4000 * 2 ** (current.attempts - 1)
          live.active.target.syncError = current.error
          if (permanent && current.kind === 'history' && live.active.kind === 'board') live.active.target.history = 'failed'
        })
      }
    } finally { this.busy = false }
  }
}
