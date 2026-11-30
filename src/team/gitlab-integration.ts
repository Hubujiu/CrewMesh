import type { GitLabApi } from './gitlab-api.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { fixedRepositoryOrigins, hasIndependentRepositoryAccount, isRepositoryV5, repositoryKinds as kinds, repositoryLabel, repositoryWebhookPath } from '../shared/gitlab.js'
import type { GitLabCommand, GitLabConnectionView, GitLabKind, GitLabRuleInput, RepositoryAccountId, RepositoryIssueNumber, RepositoryWebhookKind } from '../shared/gitlab.js'
import { emptyProject, taskAssignees, taskStatusesForType } from '../shared/project.js'
import type { ProjectTask, TaskComment } from '../shared/project.js'
import { applyProject, projectConfig } from './project.js'
import type { ProjectScope } from './project.js'
import type { State, Team } from './state.js'
import { canSyncRepositoryIssue, GitLabError, gitLabId, gitLabPath, gitLabToken, normalizeGitLabInstance } from './gitlab-contract.js'
import type { GitLabClient, GitLabIssue, GitLabNote } from './gitlab-contract.js'
import { integrationOrigin } from './github-job-state.js'
import { linkRepositoryTaskEvent } from './github-task-links.js'
import { safeGitLabPath } from './gitlab-webhook.js'
import type { GitLabEvent } from './gitlab-webhook.js'
import { attachGitLabIssue, gitLabBacklinkMarker, gitLabCommentMarker, gitLabIssueLink, gitLabIssueMarker, gitLabJobNonce, gitLabTaskState, queueGitLabHistory, queueGitLabJob, syncGitLabIssue, syncGitLabNote } from './gitlab-state.js'
import type { GitLabInstallation, GitLabJob, GitLabMember, GitLabRule } from './gitlab-state.js'

type Active = { team: Team; kind: GitLabKind; installation: GitLabInstallation; rule: GitLabRule }
const enabledBacklinks = () => ({ private: true, public: false })
const optionKeys = ['exportTasks', 'exportComments', 'includePublic', 'linkMergeRequests', 'linkCommits', 'closeOnMerge'] as const satisfies readonly (keyof GitLabRuleInput)[]
const projectRef = (rule: GitLabRule) => ({ id: rule.projectId, path: rule.project })

function requireGitLab(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GitLabError(400, message)
}

function role(team: Team, actor: string) { return team.members.find(item => item.accountId === actor)?.role }
function administrator(team: Team, actor: string) { return ['owner', 'admin'].includes(role(team, actor) ?? '') }
function member(team: Team, actor: string) { const permission = role(team, actor); return permission && permission !== 'guest' }
function personalAccounts(team: Team, kind: GitLabKind, installation?: GitLabInstallation) {
  return installation?.members ?? (hasIndependentRepositoryAccount(kind) ? team.gitlabAccounts?.[kind] : undefined) ?? []
}
function setPersonalAccounts(team: Team, kind: GitLabKind, installation: GitLabInstallation | undefined, accounts: GitLabMember[]) {
  if (installation) installation.members = accounts
  else if (hasIndependentRepositoryAccount(kind)) (team.gitlabAccounts ??= {})[kind] = accounts
}
function scopedSpace(state: State, team: Team, spaceId: string, actor: string, manage = false) {
  const space = state.spaces.find(item => item.id === spaceId && item.organizationId === team.id && !item.archived)
  return space?.members.some(item => item.accountId === actor && item.role !== 'guest' && (!manage || item.role === 'admin')) ? space : undefined
}
function isActiveRule(state: State, team: Team, rule: GitLabRule) {
  return administrator(team, rule.ownerId) && !!scopedSpace(state, team, rule.spaceId, rule.ownerId, true)
}

function visibleRule(rule: GitLabRule) {
  const { secret: _secret, ownerId: _owner, hookId: _hook, startsAt: _starts, links: _links, ...view } = rule
  return view
}

function tokenContext(team: Team, kind: GitLabKind, instance: string, account?: string) {
  return JSON.stringify(['crewmesh-gitlab', team.id, kind, instance, account ?? 'organization'])
}

function commentsChanged(before: TaskComment | undefined, current: TaskComment) {
  return before?.body !== current.body || before?.deletedAt !== current.deletedAt
}

export class GitLabIntegration {
  private readonly origin?: string
  private busy = false
  private changing = new Set<string>()

  constructor(private readonly api: GitLabApi, publicUrl: string | undefined, private readonly workspace: {
    read: () => State
    write: <T>(update: (state: State) => T) => T
    scope: (state: State, team: Team, actor: string) => ProjectScope
  }) { this.origin = integrationOrigin(publicUrl) }

  view(state: State, team: Team, actor: string): Record<GitLabKind, GitLabConnectionView> {
    const admin = administrator(team, actor)
    const mode = (kind: GitLabKind): GitLabConnectionView => {
      const installation = team.gitlab?.[kind]
      return {
        configured: this.api.configured, routable: !!this.origin,
        instances: kind === 'selfHosted' ? admin ? this.api.instances : [] : [fixedRepositoryOrigins[kind]],
        connection: installation && member(team, actor) ? { instance: installation.instance, identity: admin ? installation.identity : undefined } : undefined,
        personal: member(team, actor) ? personalAccounts(team, kind, installation).find(item => item.accountId === actor)?.identity : undefined,
        rules: admin ? installation?.rules.filter(rule => scopedSpace(state, team, rule.spaceId, actor)).map(visibleRule) ?? [] : [],
        issueBacklinks: admin ? installation?.issueBacklinks ?? enabledBacklinks() : enabledBacklinks(),
        mergeBacklinks: admin ? installation?.mergeBacklinks ?? enabledBacklinks() : enabledBacklinks(),
      }
    }
    return { jihu: mode('jihu'), selfHosted: mode('selfHosted'), gitee: mode('gitee'), gitcode: mode('gitcode'), gongfeng: mode('gongfeng') }
  }

  private client(team: Team, kind: GitLabKind, installation: GitLabInstallation, accountId?: string): GitLabClient | undefined {
    if (!this.api.configured || !administrator(team, installation.ownerId) || !this.api.allowed(kind, installation.instance)) return
    const identity = accountId && member(team, accountId) && installation.members.find(item => item.accountId === accountId)
    if (accountId && !identity) return
    const credential = identity ? identity.token : installation.token
    return { instance: installation.instance, token: this.api.open(credential, tokenContext(team, kind, installation.instance, accountId)) }
  }

  private team(state: State, teamId: string, actor: string, admin: boolean, provider: string) {
    const team = state.teams.find(item => item.id === teamId)
    requireGitLab(team && (admin ? administrator(team, actor) : member(team, actor)), admin ? `只有组织管理员可以管理 ${provider} 集成。` : `只有组织成员可以关联个人 ${provider} 账号。`)
    return team
  }

  async command(teamId: string, actor: string, command: GitLabCommand) {
    const kind = command.kind
    const provider = repositoryLabel(kind)
    const v5 = isRepositoryV5(kind)
    const independentAccount = hasIndependentRepositoryAccount(kind)
    const admin = command.type !== 'gitlab.linkAccount' && command.type !== 'gitlab.unlinkAccount'
    const state = this.workspace.read()
    const team = this.team(state, teamId, actor, admin, provider)
    const current = team.gitlab?.[kind]
    const mutate = <T>(update: (next: State, team: Team, installation?: GitLabInstallation) => T) => this.workspace.write(next => {
      const currentTeam = this.team(next, teamId, actor, admin, provider)
      const installation = currentTeam.gitlab?.[kind]
      requireGitLab(installation?.id === current?.id, `${provider} 连接已变更，请刷新设置。`)
      return update(next, currentTeam, installation)
    })
    const lock = `${teamId}:${kind}:${admin ? 'organization' : actor}`
    requireGitLab(!this.changing.has(lock), `正在保存 ${provider} 设置，请稍后重试。`)
    this.changing.add(lock)
    try {
      if (command.type === 'gitlab.connect') {
        requireGitLab(this.api.configured, '团队服务尚未配置代码托管凭据的加密密钥。')
        const instance = normalizeGitLabInstance(command.instance)
        requireGitLab(instance && this.api.allowed(kind, instance), `请使用已配置的 ${provider} 地址。`)
        requireGitLab(!current || current.instance === instance, `切换 ${provider} 实例前请断开当前连接。`)
        const token = typeof command.token === 'string' ? command.token.trim() : undefined
        requireGitLab(gitLabToken(token), `请输入 ${provider} 访问令牌。`)
        const identity = await this.api.identity({ instance, token })
        const credential = this.api.seal(token, tokenContext(team, kind, instance))
        return mutate((_next, currentTeam, installation) => {
          if (installation) Object.assign(installation, { ownerId: actor, identity, token: credential })
          else {
            (currentTeam.gitlab ??= {})[kind] = { id: randomUUID(), ownerId: actor, instance, token: credential, identity,
              members: personalAccounts(currentTeam, kind), rules: [], jobs: [], issueBacklinks: enabledBacklinks(), mergeBacklinks: enabledBacklinks() }
            if (independentAccount && currentTeam.gitlabAccounts) delete currentTeam.gitlabAccounts[kind]
          }
          return {}
        })
      }
      if (command.type === 'gitlab.linkAccount' || command.type === 'gitlab.unlinkAccount') {
        const instance = independentAccount ? fixedRepositoryOrigins[kind] : current?.instance
        requireGitLab(instance, `请先连接组织的 ${provider}。`)
        if (command.type === 'gitlab.unlinkAccount') return mutate((_next, currentTeam, installation) => {
          setPersonalAccounts(currentTeam, kind, installation, personalAccounts(currentTeam, kind, installation).filter(item => item.accountId !== actor))
          return {}
        })
        requireGitLab(this.api.configured, '团队服务尚未配置代码托管凭据的加密密钥。')
        if (!independentAccount) requireGitLab(current && this.client(team, kind, current), `组织 ${provider} 授权已失效，请重新绑定。`)
        const token = typeof command.token === 'string' ? command.token.trim() : undefined
        requireGitLab(gitLabToken(token), `请输入 ${provider} 个人访问令牌。`)
        const identity = await this.api.identity({ instance, token })
        const encrypted = this.api.seal(token, tokenContext(team, kind, instance, actor))
        return mutate((_next, currentTeam, installation) => {
          const accounts = personalAccounts(currentTeam, kind, installation).filter(item => item.accountId !== actor && member(currentTeam, item.accountId))
          requireGitLab(!accounts.some(item => item.identity.id === identity.id), `此 ${provider} 账号已关联到另一位组织成员。`)
          setPersonalAccounts(currentTeam, kind, installation, [...accounts, { accountId: actor, identity, token: encrypted }])
          return {}
        })
      }
      requireGitLab(current, `请先连接组织的 ${provider}。`)
      if (command.type === 'gitlab.disconnect') {
        let client: GitLabClient | undefined
        try { client = this.client(team, kind, current) } catch { /* Local disconnect still succeeds. */ }
        mutate((_next, currentTeam, installation) => {
          if (independentAccount) setPersonalAccounts(currentTeam, kind, undefined, installation!.members)
          delete currentTeam.gitlab![kind]
        })
        const failures = client ? (await Promise.allSettled(current.rules.map(rule => this.api.removeHook(client!, projectRef(rule), rule.hookId)))).filter(result => result.status === 'rejected').length : current.rules.length
        return { gitLabCleanup: failures }
      }
      const client = this.client(team, kind, current)
      requireGitLab(client, `组织 ${provider} 授权已失效，请重新绑定。`)
      const findRule = (next: State, currentTeam: Team, installation: GitLabInstallation, id: string | undefined) => {
        const candidate = installation.rules.find(rule => rule.id === id)
        requireGitLab(candidate && scopedSpace(next, currentTeam, candidate.spaceId, actor, true), `${provider} 同步链路不存在或不可管理。`)
        return candidate
      }
      if (command.type === 'gitlab.saveRule') {
        requireGitLab(this.origin, '请先配置团队服务的公网 HTTPS 地址。')
        const projectName = typeof command.project === 'string' ? command.project.trim() : ''
        const projectNumber = !v5 && /^\d{1,16}$/.test(projectName) ? Number(projectName) : undefined
        requireGitLab(gitLabId(projectNumber) || gitLabPath(projectName) && (!v5 || projectName.split('/').length === 2),
          v5 ? '请输入 owner/repository 格式的仓库路径。' : '请输入项目 ID 或完整项目路径。')
        requireGitLab(scopedSpace(state, team, command.spaceId, actor, true), '请选择你管理的空间。')
        requireGitLab(typeof command.importHistory === 'boolean' && optionKeys.every(key => typeof command[key] === 'boolean') && (!command.closeOnMerge || command.linkMergeRequests), `${provider} 同步选项无效。`)
        const prior = command.id === undefined ? undefined : findRule(state, team, current, command.id)
        const project = await this.api.project(client, projectNumber ?? projectName)
        requireGitLab(project.visibility !== 'public' || command.includePublic || !command.exportTasks && !command.exportComments, `请确认允许写入公开项目，或关闭向 ${provider} 写入任务和评论。`)
        requireGitLab(!prior || prior.projectId === project.id && prior.spaceId === command.spaceId, '更换项目或空间前请移除原链路。')
        requireGitLab(prior || current.rules.length < 40, `此 ${provider} 连接的项目数量已达上限。`)
        requireGitLab(!current.rules.some(item => item.id !== prior?.id && item.projectId === project.id), `${provider} 项目已经绑定到空间。`)
        requireGitLab(!command.exportTasks || !kinds.some(key => team.gitlab?.[key]?.rules.some(rule => rule.id !== prior?.id && rule.spaceId === command.spaceId && rule.exportTasks)), '同一空间只能绑定一个自动创建 Issue 的仓库。')
        const id = prior?.id ?? randomUUID()
        const secret = prior?.secret ?? randomBytes(32).toString('base64url')
        const hookId = await this.api.hook(client, project, { url: this.origin + repositoryWebhookPath(kind) + id, token: secret, push: command.linkCommits, merges: command.linkMergeRequests })
        try {
          return mutate((next, currentTeam, installation) => {
            requireGitLab(scopedSpace(next, currentTeam, command.spaceId, actor, true), '空间权限已变更。')
            const configured = prior && findRule(next, currentTeam, installation!, id)
            requireGitLab(!command.exportTasks || !kinds.some(key => currentTeam.gitlab?.[key]?.rules.some(rule => rule.id !== prior?.id && rule.spaceId === command.spaceId && rule.exportTasks)), '同一空间只能绑定一个自动创建 Issue 的仓库。')
            const settings: GitLabRuleInput = { exportTasks: command.exportTasks, exportComments: command.exportComments, includePublic: command.includePublic,
              linkCommits: command.linkCommits, linkMergeRequests: command.linkMergeRequests, closeOnMerge: command.closeOnMerge }
            const base = { project: project.path, projectId: project.id, spaceId: command.spaceId, visibility: project.visibility, ownerId: actor, hookId, ...settings }
            const rule: GitLabRule = configured ? Object.assign(configured, base) : { ...base, id, secret, startsAt: Date.now(), history: 'idle', links: [] }
            if (!configured) installation!.rules.push(rule)
            if (command.importHistory) queueGitLabHistory(installation!, rule)
            return { id }
          })
        } catch (error) {
          if (!prior) await this.api.removeHook(client, project, hookId).catch(() => {})
          throw error
        }
      }
      if (command.type === 'gitlab.removeRule') {
        const rule = findRule(state, team, current, command.id)
        mutate((next, currentTeam, installation) => {
          const existing = findRule(next, currentTeam, installation!, rule.id)
          installation!.rules = installation!.rules.filter(item => item.id !== existing.id)
          installation!.jobs = installation!.jobs.filter(item => item.ruleId !== existing.id)
        })
        try { await this.api.removeHook(client, projectRef(rule), rule.hookId); return {} }
        catch { return { gitLabCleanup: 1 } }
      }
      return mutate((next, currentTeam, installation) => {
        if (command.type === 'gitlab.backlinks') {
          requireGitLab((command.target === 'issue' || command.target === 'merge') && typeof command.private === 'boolean' && typeof command.public === 'boolean', '请选择有效的回链范围。')
          const target = command.target === 'issue' ? 'issueBacklinks' : 'mergeBacklinks'
          installation![target] = { private: command.private, public: command.public }
          return {}
        }
        const rule = findRule(next, currentTeam, installation!, command.id)
        requireGitLab(isActiveRule(next, currentTeam, rule), '同步链路的空间权限已撤回。')
        if (command.type === 'gitlab.importHistory') queueGitLabHistory(installation!, rule)
        else for (const job of installation!.jobs) if (job.ruleId === rule.id && job.error) {
          job.error = undefined; job.attempts = 0; job.nextAt = Date.now()
          if (job.kind === 'history') rule.history = 'queued'
        }
        rule.syncError = undefined
        return {}
      })
    } finally { this.changing.delete(lock) }
  }

  private ruleById(state: State, id: string): Active | undefined {
    if (!this.origin || !this.api.configured) return
    for (const team of state.teams) for (const kind of kinds) {
      const installation = team.gitlab?.[kind]
      const rule = installation?.rules.find(rule => rule.id === id)
      if (installation && rule && administrator(team, installation.ownerId) && this.api.allowed(kind, installation.instance) && isActiveRule(state, team, rule)) return { team, kind, installation, rule }
    }
  }

  webhookSecret(id: string) {
    const active = this.ruleById(this.workspace.read(), id)
    return active && !hasIndependentRepositoryAccount(active.kind) ? active.rule.secret : undefined
  }

  repositoryWebhookSecret(id: string, kind: RepositoryWebhookKind) {
    const active = this.ruleById(this.workspace.read(), id)
    return active?.kind === kind ? active.rule.secret : undefined
  }

  private async checkedProject(client: GitLabClient, { kind, rule }: Active) {
    const project = await this.api.project(client, isRepositoryV5(kind) ? rule.project : rule.projectId)
    requireGitLab(project.id === rule.projectId && (kind !== 'gongfeng' || project.path === rule.project), '仓库已变更，请重新配置同步链路。')
    return project
  }

  private issue(state: State, active: Active, issue: GitLabIssue, history = false) {
    const { team, kind, installation, rule } = active
    const project = state.project ??= emptyProject()
    if (!history && issue.updatedAt < rule.startsAt && !rule.links.some(link => link.iid === issue.iid)) return
    const scope = this.workspace.scope(state, team, rule.ownerId)
    const task = syncGitLabIssue(project, scope, installation, kind, rule, issue)
    if (!task) return
    this.backlink(installation, rule, task.id, issue.iid, 'issue')
    if (history) queueGitLabJob(installation, rule, { kind: 'notes', taskId: task.id, cursor: 1 })
    return task
  }

  private backlink(installation: GitLabInstallation, rule: GitLabRule, taskId: string, iid: RepositoryIssueNumber, target: 'issue' | 'merge') {
    const options = target === 'issue' ? installation.issueBacklinks : installation.mergeBacklinks
    if (options[rule.visibility === 'public' ? 'public' : 'private']) queueGitLabJob(installation, rule, { kind: 'backlink', taskId, iid, target })
  }

  ingest(id: string, event: GitLabEvent): number {
    const active = this.ruleById(this.workspace.read(), id)
    if (!active || hasIndependentRepositoryAccount(active.kind) || active.rule.projectId !== event.projectId || event.kind === 'issueLookup' || event.kind === 'noteLookup') return 0
    return this.applyEvent(active, event)
  }

  async ingestRepository(id: string, kind: RepositoryWebhookKind, event: GitLabEvent) {
    const active = this.ruleById(this.workspace.read(), id)
    if (active?.kind !== kind || active.rule.projectId !== event.projectId) return 0
    if (event.kind === 'issue' || event.kind === 'note') return 0
    const client = this.client(active.team, kind, active.installation)
    if (!client) return 0
    const remote = await this.checkedProject(client, active)
    if (event.kind === 'code') return this.applyEvent(active, event, remote.visibility)
    const issue = await this.api.issue(client, projectRef(active.rule), event.iid)
    if (!canSyncRepositoryIssue(issue, remote.visibility)) return 0
    if (event.kind === 'issueLookup') return this.applyEvent(active, { kind: 'issue', projectId: event.projectId, issue }, remote.visibility)
    const note = kind === 'gongfeng' ? await this.api.gongfengNote(client, projectRef(active.rule), issue.iid, event.noteId)
      : await this.findNote(client, active.rule, issue.iid, item => item.id === event.noteId)
    if (!note) return 0
    return this.applyEvent(active, { kind: 'note', projectId: event.projectId, iid: issue.iid, note }, remote.visibility, issue)
  }

  private applyEvent(source: Active, event: Exclude<GitLabEvent, { kind: 'issueLookup' | 'noteLookup' }>, visibility?: GitLabRule['visibility'], noteIssue?: GitLabIssue): number {
    return this.workspace.write(state => {
      const active = this.ruleById(state, source.rule.id)
      if (!active || active.kind !== source.kind || active.rule.projectId !== event.projectId ||
        active.rule.project !== source.rule.project || active.rule.secret !== source.rule.secret || active.installation.id !== source.installation.id ||
        active.installation.token !== source.installation.token) return 0
      const { team, kind, installation, rule } = active
      if (visibility !== undefined) rule.visibility = visibility
      rule.lastDeliveryAt = Date.now()
      if (event.kind === 'issue') return this.issue(state, active, event.issue) ? 1 : 0
      if (noteIssue && !rule.links.some(item => item.iid === noteIssue.iid)) this.issue(state, active, noteIssue)
      const project = state.project
      if (!project) return 0
      if (event.kind === 'note') {
        const link = rule.links.find(item => item.iid === event.iid)
        const task = link && this.task(project.tasks, rule, link.taskId)
        return task && link && syncGitLabNote(task, link, installation, kind, event.note, accountId => this.noteAuthor(state, team, rule, accountId)) ? 1 : 0
      }
      if (event.linkKind === 'commit' ? !rule.linkCommits : !rule.linkMergeRequests) return 0
      const items = event.entries.map(({ authorId, ...item }) => {
        const author = authorId && installation.members.find(member => member.identity.id === authorId)
        const authorName = author ? this.noteAuthor(state, team, rule, author.accountId) : undefined
        const url = safeGitLabPath(installation.instance, rule.project, event.linkKind === 'commit' ? 'commit' : 'merge_requests', item.id)
        return { ...item, url, authorName }
      })
      const changed = linkRepositoryTaskEvent(project.tasks, [rule.spaceId], { kind: event.linkKind, repository: rule.project, items }, 'gitlabLinks', installation.instance)
      for (const { task, link } of changed) {
        if (link.kind !== 'pull_request') continue
        this.backlink(installation, rule, task.id, Number(link.id), 'merge')
        if (link.state !== 'merged' || !rule.closeOnMerge || gitLabTaskState(project, task) === 'closed') continue
        const status = taskStatusesForType(projectConfig(project, task.spaceId), task.typeId).find(item => item.group === 'done')
        if (!status) continue
        applyProject(project, this.workspace.scope(state, team, rule.ownerId), { type: 'task.update', id: task.id, patch: { status: status.id } })
        if (gitLabIssueLink(rule, task.id) && rule.exportTasks) queueGitLabJob(installation, rule, { kind: 'export', taskId: task.id, revision: task.updatedAt, nonce: gitLabJobNonce() })
      }
      return changed.length
    })
  }

  private noteAuthor(state: State, team: Team, rule: GitLabRule, accountId: string) {
    return member(team, accountId) && scopedSpace(state, team, rule.spaceId, accountId) ? state.users.find(item => item.id === accountId)?.name : undefined
  }

  private task(tasks: ProjectTask[], rule: GitLabRule, id: string) {
    return tasks.find(task => task.id === id && task.spaceId === rule.spaceId && !task.archived && task.deletedAt === undefined)
  }

  queue(previous: State, state: State, actorId?: string) {
    if (!this.origin || !this.api.configured || !state.project || !state.teams.some(team => kinds.some(kind => team.gitlab?.[kind]?.rules.length))) return
    const oldTasks = new Map(previous.project?.tasks.map(task => [task.id, task]))
    const changed = state.project.tasks.filter(task => !task.archived && task.deletedAt === undefined && oldTasks.get(task.id)?.updatedAt !== task.updatedAt)
    if (!changed.length) return
    for (const team of state.teams) for (const kind of kinds) {
      const installation = team.gitlab?.[kind]
      if (!installation || !administrator(team, installation.ownerId) || !this.api.allowed(kind, installation.instance)) continue
      for (const rule of installation.rules) {
        if (!isActiveRule(state, team, rule)) continue
        for (const task of changed) {
          if (task.spaceId !== rule.spaceId) continue
          const before = oldTasks.get(task.id)
          const link = gitLabIssueLink(rule, task.id)
          const fields = !before || before.title !== task.title || before.description !== task.description || before.status !== task.status || JSON.stringify(taskAssignees(before)) !== JSON.stringify(taskAssignees(task))
          if (rule.exportTasks && fields && (link || !task.external && task.createdAt >= rule.startsAt)) queueGitLabJob(installation, rule,
            { kind: 'export', taskId: task.id, revision: task.updatedAt, nonce: gitLabJobNonce(), actorId })
          if (!rule.exportComments || !actorId || !member(team, actorId) || !scopedSpace(state, team, rule.spaceId, actorId) ||
              (!link && !installation.jobs.some(job => job.kind === 'export' && job.ruleId === rule.id && job.taskId === task.id))) continue
          for (const comment of task.comments) {
            if (comment.authorId !== actorId || !commentsChanged(before?.comments.find(item => item.id === comment.id), comment)) continue
            queueGitLabJob(installation, rule, { kind: 'comment', taskId: task.id, commentId: comment.id, revision: task.updatedAt, nonce: gitLabJobNonce(), actorId })
          }
        }
      }
    }
  }

  private async findNote(client: GitLabClient, rule: GitLabRule, iid: RepositoryIssueNumber, matches: (note: GitLabNote) => boolean, target: 'issue' | 'merge' = 'issue') {
    let cursor = 1
    for (let step = 0; step < 8; step++) {
      const batch = await this.api.notes(client, projectRef(rule), iid, cursor, target)
      const note = batch.values.find(matches)
      if (note) return note
      if (!batch.next || batch.next <= cursor) return
      cursor = batch.next
    }
  }

  private liveWrite(rule: GitLabRule, job: GitLabJob, taskId: string, visibility: GitLabRule['visibility']) {
    const state = this.workspace.read()
    const active = this.ruleById(state, rule.id)
    if (!active?.installation.jobs.some(item => item.id === job.id) || !state.project || !this.task(state.project.tasks, active.rule, taskId)) return false
    if (job.kind === 'backlink') return (job.target === 'issue' ? active.installation.issueBacklinks : active.installation.mergeBacklinks)[visibility === 'public' ? 'public' : 'private']
    if (visibility === 'public' && !active.rule.includePublic) return false
    if (job.kind === 'export') return active.rule.exportTasks
    return job.kind === 'comment' && active.rule.exportComments && !!member(active.team, job.actorId) && !!scopedSpace(state, active.team, active.rule.spaceId, job.actorId)
  }

  private async runJob(state: State, work: Active, job: GitLabJob, client: GitLabClient) {
    const { team, kind, installation, rule } = work
    const verifyVisibility = hasIndependentRepositoryAccount(kind)
    const reference = projectRef(rule)
    if (job.kind === 'history') {
      const remote = verifyVisibility ? await this.checkedProject(client, work) : undefined
      const batch = await this.api.issues(client, reference, job.cursor)
      return (next: State, active: Active, current: GitLabJob) => {
        if (remote) active.rule.visibility = remote.visibility
        for (const issue of batch.values) this.issue(next, active, issue, true)
        if (current.kind === 'history' && batch.next && batch.next > job.cursor) { current.cursor = batch.next; current.nextAt = Date.now(); return false }
        active.rule.history = 'complete'
      }
    }
    const project = state.project
    const task = project && this.task(project.tasks, rule, job.taskId)
    if (!task) return
    const link = gitLabIssueLink(rule, task.id)
    if (job.kind === 'notes' && link) {
      if (verifyVisibility) {
        const remote = await this.checkedProject(client, work)
        if (!canSyncRepositoryIssue(await this.api.issue(client, reference, link.iid), remote.visibility)) return
      }
      const batch = await this.api.notes(client, reference, link.iid, job.cursor)
      return (next: State, active: Active, current: GitLabJob) => {
        const saved = next.project && this.task(next.project.tasks, active.rule, task.id)
        const record = gitLabIssueLink(active.rule, task.id)
        if (!saved || !record) return
        for (const note of batch.values.reverse()) syncGitLabNote(saved, record, active.installation, kind, note, accountId => this.noteAuthor(next, active.team, active.rule, accountId))
        saved.comments.sort((a, b) => a.createdAt - b.createdAt)
        if (current.kind === 'notes' && batch.next && batch.next > job.cursor) { current.cursor = batch.next; current.nextAt = Date.now(); return false }
      }
    }
    if (job.kind === 'backlink') {
      const options = job.target === 'issue' ? installation.issueBacklinks : installation.mergeBacklinks
      if (!options.private && !options.public) return
      const remote = await this.checkedProject(client, work)
      if (!options[remote.visibility === 'public' ? 'public' : 'private']) return
      if (job.target === 'issue' && !canSyncRepositoryIssue(await this.api.issue(client, reference, job.iid), remote.visibility)) return
      const marker = gitLabBacklinkMarker(task.id, job.target)
      if (!await this.findNote(client, rule, job.iid, item => item.body.includes(marker), job.target) && this.liveWrite(rule, job, task.id, remote.visibility)) {
        await this.api.createNote(client, reference, job.iid, `CrewMesh 任务 [${task.key}](${this.origin}/task/${task.id}?organization=${team.id})\n\n${marker}`, job.target)
      }
      return
    }
    if (job.kind === 'export' && rule.exportTasks && (link || !task.external)) {
      const remote = await this.checkedProject(client, work)
      if (remote.visibility === 'public' && !rule.includePublic) throw new GitLabError(403, '项目已公开，请确认是否允许向它同步任务和评论。')
      const issue = await this.exportIssue(client, work, job, task, gitLabTaskState(project!, task), remote.visibility, link?.iid, link?.assignees)
      if (!issue || issue.confidential) return
      return (next: State, active: Active, current: GitLabJob) => {
        const saved = next.project && this.task(next.project.tasks, active.rule, task.id)
        if (!saved) return
        const record = attachGitLabIssue(active.installation, kind, active.rule, saved, issue)
        record.updatedAt = Math.max(record.updatedAt, issue.updatedAt)
        record.assignees = issue.assignees.map(account => account.id)
        this.backlink(active.installation, active.rule, saved.id, issue.iid, 'issue')
        if (current.kind === 'export' && current.revision > job.revision) return false
      }
    }
    if (job.kind === 'comment' && rule.exportComments && member(team, job.actorId) && scopedSpace(state, team, rule.spaceId, job.actorId)) {
      if (!link) {
        if (installation.jobs.some(item => item.ruleId === rule.id && item.kind === 'export' && item.taskId === task.id)) return (_next: State, _active: Active, current: GitLabJob) => { current.nextAt = Date.now() + 2000; return false }
        return
      }
      const comment = task.comments.find(item => item.id === job.commentId && item.authorId === job.actorId)
      if (!comment) return
      const remote = await this.checkedProject(client, work)
      if (!canSyncRepositoryIssue(await this.api.issue(client, reference, link.iid), remote.visibility)) return
      if (remote.visibility === 'public' && !rule.includePublic) throw new GitLabError(403, '项目已公开，请确认是否允许向它同步任务和评论。')
      const previous = link.notes.find(item => item.commentId === comment.id)
      const note = await this.exportNote(client, work, job, link.iid, comment, remote.visibility, previous?.remoteId)
      return (_next: State, active: Active, current: GitLabJob) => {
        const target = gitLabIssueLink(active.rule, task.id)
        if (!target) return
        if (note && !target.notes.some(item => item.remoteId === note.id)) target.notes.push({ remoteId: note.id, commentId: comment.id, updatedAt: note.updatedAt, authoredBy: job.actorId })
        if (current.kind === 'comment' && current.revision > job.revision) return false
      }
    }
  }

  private async exportIssue(client: GitLabClient, active: Active, job: Extract<GitLabJob, { kind: 'export' }>, task: ProjectTask, state: GitLabIssue['state'], visibility: GitLabRule['visibility'], iid?: RepositoryIssueNumber, assignees: RepositoryAccountId[] = []) {
    const { team, kind, installation, rule } = active
    const reference = projectRef(rule)
    const marker = gitLabIssueMarker(job.nonce)
    const known = installation.members.filter(item => member(team, item.accountId))
    const localMembers = new Set(taskAssignees(task).flatMap(item => item.kind === 'member' ? [item.id] : []))
    const selected = known.filter(item => localMembers.has(item.accountId))
    let issue = iid ? await this.api.issue(client, reference, iid) : undefined
    if (!issue && job.attempts) {
      const batch = await this.api.issues(client, reference, 1, job.nonce)
      issue = batch.values.find(item => item.description.includes(marker))
      if (issue?.privacyKnown === false) issue = await this.api.issue(client, reference, issue.iid)
    }
    if (!this.liveWrite(rule, job, task.id, visibility)) return
    if (issue && !canSyncRepositoryIssue(issue, visibility)) return
    const v5 = isRepositoryV5(kind)
    const keep = (id: RepositoryAccountId) => !known.some(member => member.identity.id === id)
    const ids = [...new Set([...assignees.filter(keep), ...selected.map(item => item.identity.id)])]
    const usernames = [...new Set([...(issue?.assignees.filter(item => keep(item.id)).map(item => item.username) ?? []), ...selected.map(item => item.identity.username)])]
    const names = kind === 'gitee' ? usernames.slice(0, 1) : usernames
    const remoteMarker = issue && /<!-- crewmesh-gitlab-issue:[a-z0-9_-]{24} -->/i.exec(issue.description)?.[0]
    const description = [task.description, remoteMarker ?? (!issue ? marker : '')].filter(Boolean).join('\n\n')
    const body = { title: task.title, description, ...(v5 ? { assignee_names: names } : { assignee_ids: ids }) }
    if (!issue) {
      let personal: GitLabClient | undefined
      try { personal = this.client(team, kind, installation, task.creatorId) } catch { /* The organization account can create issues when personal authorization is unavailable. */ }
      if (personal) {
        try { issue = await this.api.createIssue(personal, reference, body) }
        catch (error) { if (!(error instanceof GitLabError && [401, 403].includes(error.status))) throw error }
      }
      if (!issue && this.liveWrite(rule, job, task.id, visibility)) issue = await this.api.createIssue(client, reference, body)
      if (!issue || !canSyncRepositoryIssue(issue, visibility)) return issue
    }
    const remoteAssignees = issue.assignees.map(item => v5 ? item.username : item.id).sort()
    if (issue.title === body.title && issue.description === body.description && issue.state === state && JSON.stringify(remoteAssignees) === JSON.stringify((v5 ? names : ids).sort())) return issue
    return this.liveWrite(rule, job, task.id, visibility) ? this.api.updateIssue(client, reference, issue.iid, { ...body, state_event: issue.state === state ? undefined : state === 'closed' ? 'close' : 'reopen' }) : issue
  }

  private async exportNote(client: GitLabClient, active: Active, job: Extract<GitLabJob, { kind: 'comment' }>, iid: RepositoryIssueNumber, comment: TaskComment, visibility: GitLabRule['visibility'], noteId?: number): Promise<GitLabNote | undefined> {
    const { team, kind, installation, rule } = active
    let personal: GitLabClient | undefined
    try { personal = this.client(team, kind, installation, job.actorId) } catch { /* The organization credential can post when personal authorization expired. */ }
    const marker = gitLabCommentMarker(job.nonce)
    const prior = !noteId && job.attempts ? await this.findNote(client, rule, iid, item => item.body.includes(marker)) : undefined
    const remote = noteId || prior?.id
    const send = async (credential: GitLabClient, fallback: boolean) => {
      if (!this.liveWrite(rule, job, job.taskId, visibility)) return
      const body = `${fallback ? `**${comment.authorName.replace(/[\\*[\]<>]/g, '\\$&')} · CrewMesh**\n\n` : ''}${comment.body}\n\n${marker}`
      if (remote) { await this.api.changeNote(credential, projectRef(rule), iid, remote, comment.deletedAt === undefined ? body : undefined); return prior }
      if (comment.deletedAt === undefined) return this.api.createNote(credential, projectRef(rule), iid, body)
    }
    if (personal) {
      try { return await send(personal, false) }
      catch (error) { if (!(error instanceof GitLabError && [401, 403].includes(error.status))) throw error }
    }
    return send(client, true)
  }

  async process() {
    if (this.busy || !this.origin || !this.api.configured) return
    const state = this.workspace.read()
    const now = Date.now()
    const candidate = state.teams.flatMap(team => kinds.flatMap(kind => team.gitlab?.[kind]?.jobs.filter(job => job.nextAt <= now) ?? [])).sort((a, b) => a.nextAt - b.nextAt)[0]
    if (!candidate) return
    this.busy = true
    try {
      const active = this.ruleById(state, candidate.ruleId)
      if (!active) {
        this.workspace.write(next => {
          for (const team of next.teams) for (const kind of kinds) {
            const installation = team.gitlab?.[kind]
            if (installation) installation.jobs = installation.jobs.filter(job => job.id !== candidate.id)
          }
        })
        return
      }
      try {
        const client = this.client(active.team, active.kind, active.installation)
        requireGitLab(client, '组织 GitLab 授权已失效。')
        const complete = await this.runJob(state, active, candidate, client)
        this.workspace.write(next => {
          const live = this.ruleById(next, candidate.ruleId)
          const item = live?.installation.jobs.find(job => job.id === candidate.id)
          if (!live || !item) return
          const done = complete?.(next, live, item)
          if (done !== false) live.installation.jobs = live.installation.jobs.filter(job => job.id !== item.id)
          if (!live.installation.jobs.some(job => job.ruleId === live.rule.id && job.error)) live.rule.syncError = undefined
        })
      } catch (error) {
        this.workspace.write(next => {
          const live = this.ruleById(next, candidate.ruleId)
          const item = live?.installation.jobs.find(job => job.id === candidate.id)
          if (!live || !item || 'revision' in candidate && 'revision' in item && item.revision > candidate.revision) return
          item.attempts++
          item.error = error instanceof GitLabError ? error.message : 'GitLab 同步遇到错误，可重试。'
          live.rule.syncError = item.error
          const permanent = error instanceof GitLabError && [400, 401, 403, 404, 422].includes(error.status) || item.attempts >= 5
          item.nextAt = permanent ? Number.MAX_SAFE_INTEGER : Date.now() + 4000 * 2 ** (item.attempts - 1)
          if (item.kind === 'history' && permanent) live.rule.history = 'failed'
        })
      }
    } finally { this.busy = false }
  }
}
