import type { Instance, Page, Destination, Import, Rule, Outbound, TapdState } from './tapd-state.js'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { taskStatusGroup } from '../shared/project.js'
import type { ProjectTask, TaskStatusGroup } from '../shared/project.js'
import { isTapdProjectId, parseTapdItemId, tapdReference, tapdWebhookPath } from '../shared/tapd.js'
import type { TapdCommand, TapdDirection, TapdKind, TapdView } from '../shared/tapd.js'
import type { WorkspaceResult } from '../shared/workspace.js'
import { integrationOrigin } from './github-job-state.js'
import { applyProject, projectConfig } from './project.js'
import type { ProjectScope } from './project.js'
import type { State, Team } from './state.js'
import { TapdApiError } from './tapd-api.js'
import type { TapdApi, TapdCredentials, TapdRemoteItem } from './tapd-api.js'
import { applyTapdItem, mappedTapdStatus, tapdCreationMarker, tapdCreationToken, tapdDescription, tapdMirroredTask, tapdOutboundHtml, tapdTaskKind } from './tapd-tasks.js'
import type { TapdField } from './tapd-tasks.js'
import type { TapdWebhookEvent } from './tapd-webhook.js'

export interface TapdVault {
  seal(value: string, context: string): string
  open(value: string, context: string): string
}
export interface TapdOptions { api: TapdApi; publicUrl?: string; tokenKey?: string; vault?: TapdVault }

export function tapdKeyVault(rawKey: string | undefined): TapdVault | undefined {
  if (!rawKey || !/^[A-Za-z0-9+/]{43}=$/.test(rawKey)) return
  const key = Buffer.from(rawKey, 'base64')
  if (key.length !== 32 || key.toString('base64') !== rawKey) return
  return {
    seal(value, context) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(context))
      const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return [iv, cipher.getAuthTag(), body].map(field => field.toString('base64url')).join('.')
    },
    open(value, context) {
      const [iv, tag, body, extra] = value.split('.')
      if (!iv || !tag || !body || extra !== undefined) throw new Error('无效的凭据。')
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
      decipher.setAAD(Buffer.from(context))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
    },
  }
}

const pollInterval = 60_000
const maxDeliveries = 2000
const maxOutbound = 2000
const allFields: TapdField[] = ['title', 'description', 'status']
const unavailable = '项目或目标空间已不可用，请检查实例和权限。'
const initialState = (): TapdState => ({ instances: [], rules: [], imports: [], deliveries: [], outbound: [], receipts: [] })
const admin = (team: Team, actor: string) => team.members.some(member => member.accountId === actor && (member.role === 'owner' || member.role === 'admin'))

function requireTapd(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
function spaceAllows(state: State, team: Team, actor: string, spaceId: string, manage: boolean) {
  return team.members.some(member => member.accountId === actor && member.role !== 'guest') &&
    state.spaces.some(space => space.id === spaceId && space.organizationId === team.id && !space.archived &&
      space.members.some(member => member.accountId === actor && (manage ? member.role === 'admin' : member.role !== 'guest')))
}
function inScope(state: State, team: Team, target: Destination) {
  return admin(team, target.ownerId) && spaceAllows(state, team, target.ownerId, target.spaceId, true) &&
    !!team.tapd?.instances.find(instance => instance.id === target.instanceId)?.projects.some(project => project.id === target.projectId)
}
function context(teamId: string, instanceId: string, purpose: string) { return JSON.stringify(['tapd', teamId, instanceId, purpose]) }
function nextPage(page: Page, cursor?: string): Page | undefined {
  if (cursor) return { kind: page.kind, cursor }
  if (page.kind === 'story') return { kind: 'bug' }
}
function dir(value: unknown): value is TapdDirection { return value === 'inbound' || value === 'outbound' || value === 'two-way' }
function receives(direction: TapdDirection) { return direction !== 'outbound' }
function sends(direction: TapdDirection) { return direction !== 'inbound' }
function writableTask(state: State, spaceId: string, taskId: string) {
  return state.project?.tasks.find(task => task.id === taskId && task.spaceId === spaceId && !task.archived && task.deletedAt === undefined)
}
function fieldsChanged(before: ProjectTask | undefined, task: ProjectTask): TapdField[] {
  if (!before) return allFields.slice()
  return allFields.filter(field => before[field] !== task[field])
}
function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) && !('code' in error)
    ? error.message.slice(0, 220) : 'TAPD 同步失败，请稍后重试。'
}
function delay(attempts: number) { return Math.min(120_000, 5_000 * 2 ** (attempts - 1)) }

type Work = { teamId: string; id: string; nextAt: number; kind: 'poll' | 'import' | 'delivery' | 'outbound' }
type Host = {
  read: () => State
  write: <T>(update: (state: State) => T) => T
  scope: (state: State, team: Team, actor: string) => ProjectScope
}

export class TapdIntegration {
  private readonly origin?: string
  private readonly vault?: TapdVault
  private readonly catalogChanges = new Set<string>()
  private readonly labels = new Map<string, { value: Record<string, string>; expires: number }>()
  private busy = false

  constructor(private readonly api: TapdApi, options: { publicUrl?: string; tokenKey?: string; vault?: TapdVault }, private readonly host: Host) {
    this.origin = integrationOrigin(options.publicUrl)
    this.vault = options.vault ?? tapdKeyVault(options.tokenKey)
  }

  view(state: State, team: Team, actor: string): TapdView | undefined {
    if (!admin(team, actor)) return
    const integration = team.tapd
    return {
      configured: !!this.vault,
      webhookConfigured: !!this.origin && !!this.vault,
      instances: integration?.instances.map(({ id, label, mode, companyId, projects }) => ({ id, label, mode, companyId, projects })) ?? [],
      rules: integration?.rules.filter(rule => spaceAllows(state, team, actor, rule.spaceId, true)).map(rule => ({
        id: rule.id, instanceId: rule.instanceId, projectId: rule.projectId, projectName: rule.projectName,
        spaceId: rule.spaceId, direction: rule.direction, lastRunAt: rule.lastRunAt,
        error: inScope(state, team, rule)
          ? rule.error ?? integration.outbound.find(job => job.ruleId === rule.id && job.error)?.error
          : unavailable,
      })) ?? [],
      imports: integration?.imports.filter(item => spaceAllows(state, team, actor, item.spaceId, true))
        .map(({ id, instanceId, projectId, projectName, spaceId, status, imported, updated, skipped, error, ruleId }) => ({
          id, instanceId, projectId, projectName, spaceId, status, imported, updated, skipped, error, ruleId,
        })) ?? [],
    }
  }

  private team(state: State, teamId: string, actor: string) {
    const team = state.teams.find(value => value.id === teamId)
    requireTapd(team && admin(team, actor), '只有组织管理员可以管理 TAPD 集成。')
    return team
  }

  private credentials(team: Team, instance: Instance): TapdCredentials {
    requireTapd(this.vault, '请为团队服务配置 TAPD 凭据加密密钥。')
    try {
      return JSON.parse(this.vault.open(instance.credential, context(team.id, instance.id, 'account'))) as TapdCredentials
    } catch { throw new Error('TAPD 凭据无法读取，请重新绑定 API 账号。') }
  }

  private async catalog(teamId: string, actor: string, command: Extract<TapdCommand, { type: 'tapd.bind' }> | { type: 'tapd.refresh'; instanceId: string }) {
    const team = this.team(this.host.read(), teamId, actor)
    const requested = command.instanceId
    const previous = requested && team.tapd?.instances.find(item => item.id === requested)
    requireTapd(requested === undefined || previous, 'TAPD 实例不存在。')
    const binding = command.type === 'tapd.bind' ? command : undefined
    const enterprise = binding && binding.mode !== 'personal-token' ? binding : undefined
    const mode = binding ? binding.mode ?? 'account' : (previous as Instance).mode
    requireTapd(mode === 'account' || mode === 'personal-token', '凭据类型无效。')
    const companyId = mode === 'account' ? enterprise?.companyId ?? (previous as Instance | undefined)?.companyId : undefined
    requireTapd(mode === 'personal-token' || isTapdProjectId(companyId), '请输入有效的 TAPD 公司 ID。')
    requireTapd(!previous || mode === previous.mode && companyId === previous.companyId, '要更换公司或凭据类型，请绑定新的 TAPD 实例。')
    const label = command.type === 'tapd.bind' ? command.label : previous && previous.label
    requireTapd(typeof label === 'string' && label.trim() && label.trim().length <= 80 && !label.includes('\0'), '请输入不超过 80 字的实例名称。')
    const key = context(team.id, companyId ?? requested ?? label.trim().toLowerCase(), 'catalog')
    requireTapd(!this.catalogChanges.has(key), '此实例正在验证，请稍后重试。')
    this.catalogChanges.add(key)
    try {
      const credentials: TapdCredentials = enterprise ? { username: enterprise.username, password: enterprise.password }
        : binding?.mode === 'personal-token' ? { token: binding.token } : this.credentials(team, previous as Instance)
      const result = await this.api.projects(credentials, companyId)
      const projects = [...new Map(result.filter(project => isTapdProjectId(project.id)).map(project => [project.id, project])).values()]
      requireTapd(projects.length > 0, '此 API 账号没有可用的 TAPD 项目，请检查公司 ID 和访问权限。')
      return this.host.write(state => {
        const current = this.team(state, teamId, actor)
        const integration = current.tapd ??= initialState()
        const live = requested && integration.instances.find(item => item.id === requested)
        requireTapd(requested === undefined || live && previous && live.credential === previous.credential, '实例已更改，请重新打开设置。')
        requireTapd(!companyId || !integration.instances.some(item => item.id !== requested && item.companyId === companyId), '此 TAPD 公司已绑定，可更新现有实例。')
        requireTapd(!integration.instances.some(item => item.id !== requested && item.label.toLowerCase() === label.trim().toLowerCase()), '此实例名称已使用。')
        requireTapd(live || integration.instances.length < 20, 'TAPD 绑定实例已达上限。')
        const id = live ? live.id : randomUUID()
        const credential = command.type === 'tapd.bind'
          ? this.vault!.seal(JSON.stringify(credentials), context(teamId, id, 'account')) : (live as Instance).credential
        const instance: Instance = { id, companyId, mode, label: label.trim(), projects, credential }
        if (live) Object.assign(live, instance)
        else integration.instances.push(instance)
        for (const target of [...integration.rules, ...integration.imports].filter(value => value.instanceId === id)) {
          target.projectName = projects.find(value => value.id === target.projectId)?.name ?? target.projectName
        }
        for (const cacheKey of this.labels.keys()) if (cacheKey.startsWith(teamId + '/' + id + '/')) this.labels.delete(cacheKey)
        return { id }
      })
    } finally { this.catalogChanges.delete(key) }
  }

  private destination(state: State, team: Team, actor: string, input: { instanceId: string; projectId: string; spaceId: string }): Destination {
    const instance = team.tapd?.instances.find(item => item.id === input.instanceId)
    const project = instance?.projects.find(item => item.id === input.projectId)
    requireTapd(instance && project && spaceAllows(state, team, actor, input.spaceId, true), '请选择可访问的 TAPD 项目和可管理的目标空间。')
    return { instanceId: instance.id, projectId: project.id, projectName: project.name, spaceId: input.spaceId, ownerId: actor }
  }

  private saveRule(integration: TapdState, target: Destination, direction: TapdDirection, previous?: Rule): Rule {
    requireTapd(!integration.rules.some(rule => rule.id !== previous?.id && rule.projectId === target.projectId &&
      (rule.spaceId === target.spaceId || sends(rule.direction) && sends(direction))), '此 TAPD 项目已配置相同目标或写回链路。')
    requireTapd(!sends(direction) || !integration.rules.some(rule => rule.id !== previous?.id && rule.spaceId === target.spaceId &&
      sends(rule.direction)), '一个目标空间只能开启一条 TAPD 写回链路。')
    const now = Date.now()
    if (previous) {
      if (!sends(previous.direction) && sends(direction)) previous.exportStart = now
      if (!receives(previous.direction) && receives(direction)) {
        previous.start = Math.floor(now / 1000) * 1000
        previous.poll = { watermark: previous.start, nextAt: now, attempts: 0 }
      }
      previous.direction = direction
      previous.ownerId = target.ownerId
      previous.error = undefined
      previous.poll.nextAt = now
      if (!sends(direction)) integration.outbound = integration.outbound.filter(job => job.ruleId !== previous.id)
      if (!receives(direction)) integration.deliveries = integration.deliveries.filter(job => job.ruleId !== previous.id)
      return previous
    }
    requireTapd(integration.rules.length < 100, '同步链路已达上限。')
    const start = Math.floor(now / 1000) * 1000
    const rule: Rule = { ...target, id: randomUUID(), direction, start, exportStart: sends(direction) ? now : undefined,
      mirrors: {}, poll: { watermark: start, nextAt: now, attempts: 0 } }
    integration.rules.push(rule)
    return rule
  }

  private queueImport(integration: TapdState, target: Destination, ruleId?: string) {
    const existing = integration.imports.find(item => item.projectId === target.projectId && item.spaceId === target.spaceId &&
      (item.status === 'queued' || item.status === 'running'))
    if (existing) {
      requireTapd(existing.ruleId === ruleId, '该项目正在导入到此空间，请等本次导入完成。')
      return existing
    }
    requireTapd(integration.imports.filter(item => item.status !== 'complete').length < 50, '待处理的 TAPD 导入已达上限。')
    const item: Import = { ...target, id: randomUUID(), ruleId, status: 'queued', imported: 0, skipped: 0, updated: 0,
      nextAt: Date.now(), attempts: 0, page: { kind: 'story' } }
    const complete = integration.imports.filter(job => job.status === 'complete').slice(0, 14)
    integration.imports = [item, ...integration.imports.filter(job => job.status !== 'complete'), ...complete]
    return item
  }

  async command(teamId: string, actor: string, command: TapdCommand): Promise<WorkspaceResult> {
    requireTapd(this.vault, 'TAPD 凭据加密当前不可用。')
    if (command.type === 'tapd.bind' || command.type === 'tapd.refresh') return this.catalog(teamId, actor, command)
    return this.host.write(state => {
      const team = this.team(state, teamId, actor)
      const integration = team.tapd ??= initialState()
      if (command.type === 'tapd.disconnect') {
        const instance = integration.instances.find(item => item.id === command.instanceId)
        requireTapd(instance, 'TAPD 实例不存在。')
        const rules = integration.rules.filter(rule => rule.instanceId === instance.id)
        const activeImports = integration.imports.filter(item => item.instanceId === instance.id && (item.status === 'queued' || item.status === 'running'))
        requireTapd([...rules, ...activeImports].every(item => spaceAllows(state, team, actor, item.spaceId, true)), '实例关联了你无权管理的空间，请由对应管理员处理。')
        const ids = new Set(rules.map(rule => rule.id))
        integration.instances = integration.instances.filter(item => item.id !== instance.id)
        integration.rules = integration.rules.filter(rule => !ids.has(rule.id))
        integration.imports = integration.imports.filter(item => item.instanceId !== instance.id)
        integration.outbound = integration.outbound.filter(job => !ids.has(job.ruleId))
        integration.deliveries = integration.deliveries.filter(job => !ids.has(job.ruleId))
        return {}
      }
      if (command.type === 'tapd.saveRule' || command.type === 'tapd.import') {
        const target = this.destination(state, team, actor, command)
        const direction = command.type === 'tapd.saveRule' ? command.direction : command.sync
        requireTapd(direction === undefined && command.type === 'tapd.import' || dir(direction), '同步方向无效。')
        const instance = integration.instances.find(item => item.id === target.instanceId)!
        requireTapd(instance.mode !== 'personal-token' || !direction || direction === 'outbound', '个人访问令牌仅支持从 CrewMesh 同步到 TAPD。')
        const ruleId = command.type === 'tapd.saveRule' ? command.ruleId : undefined
        const previous = ruleId === undefined ? undefined : integration.rules.find(item => item.id === ruleId)
        requireTapd(ruleId === undefined || previous && previous.instanceId === target.instanceId &&
          previous.projectId === target.projectId && previous.spaceId === target.spaceId, '项目和空间已绑定。请新建链路以更换目标。')
        const rule = direction ? this.saveRule(integration, target, direction, previous) : undefined
        const related = rule ?? integration.rules.find(value => value.projectId === target.projectId &&
          value.spaceId === target.spaceId && value.instanceId === target.instanceId && inScope(state, team, value))
        const item = command.type === 'tapd.import' || command.history === true ? this.queueImport(integration, target, related?.id) : undefined
        return { id: command.type === 'tapd.saveRule' ? rule?.id : item?.id }
      }
      if (command.type === 'tapd.retryImport') {
        const job = integration.imports.find(item => item.id === command.importId)
        requireTapd(job?.status === 'failed', '该导入当前无需重试。')
        requireTapd(!integration.imports.some(item => item.id !== job.id && item.projectId === job.projectId && item.spaceId === job.spaceId &&
          (item.status === 'queued' || item.status === 'running')), '相同目标有正在处理的导入，请等待完成。')
        const target = this.destination(state, team, actor, job)
        Object.assign(job, { ownerId: target.ownerId, status: 'queued', error: undefined, attempts: 0, nextAt: Date.now() })
        return { id: job.id }
      }
      requireTapd('ruleId' in command, '未知的 TAPD 操作。')
      const rule = integration.rules.find(item => item.id === command.ruleId)
      requireTapd(rule && spaceAllows(state, team, actor, rule.spaceId, true), '同步链路不存在或无法管理。')
      if (command.type === 'tapd.removeRule') {
        integration.rules = integration.rules.filter(item => item.id !== rule.id)
        integration.deliveries = integration.deliveries.filter(item => item.ruleId !== rule.id)
        integration.outbound = integration.outbound.filter(item => item.ruleId !== rule.id)
        integration.imports = integration.imports.filter(item => item.ruleId !== rule.id || item.status === 'complete')
        return {}
      }
      const target = this.destination(state, team, actor, rule)
      if (command.type === 'tapd.history') return { id: this.queueImport(integration, target, rule.id).id }
      if (command.type === 'tapd.runRule') {
        rule.ownerId = target.ownerId
        rule.error = undefined
        Object.assign(rule.poll, { nextAt: Date.now(), attempts: 0 })
        for (const job of integration.outbound.filter(item => item.ruleId === rule.id && item.error)) {
          Object.assign(job, { error: undefined, attempts: 0, nextAt: Date.now() })
        }
        return {}
      }
      requireTapd(command.type === 'tapd.webhook' && this.origin, '团队服务尚未配置 TAPD 的公网 HTTPS 地址。')
      requireTapd(receives(rule.direction), '仅写回 TAPD 的链路无需 Webhook。')
      const binding = context(team.id, rule.id, 'webhook')
      const secret = rule.webhook ? this.vault!.open(rule.webhook, binding) : randomBytes(32).toString('base64url')
      rule.webhook ??= this.vault!.seal(secret, binding)
      return { tapdWebhook: { url: this.origin + tapdWebhookPath + rule.id, secret } }
    })
  }

  queue(previous: State, next: State, actor: string | undefined) {
    if (!this.vault || !actor || !next.project) return
    const routes = next.teams.flatMap(team => (team.tapd?.rules ?? []).filter(rule => sends(rule.direction) &&
      inScope(next, team, rule) && spaceAllows(next, team, actor, rule.spaceId, false)).map(rule => ({ team, rule })))
    if (!routes.length) return
    const oldTasks = new Map(previous.project?.tasks.map(task => [task.id, task]))
    const bySpace = new Map(routes.map(route => [route.rule.spaceId, route]))
    for (const task of next.project.tasks) {
      const route = bySpace.get(task.spaceId)
      if (!route || task.archived || task.deletedAt !== undefined) continue
      const { team, rule } = route
      const prior = oldTasks.get(task.id)
      if (prior && prior.spaceId !== task.spaceId || !prior && task.external) continue
      const fields = fieldsChanged(prior, task)
      const kind = tapdTaskKind(task, rule.projectId)
      if (!kind || !fields.length || !task.external && task.createdAt < (rule.exportStart ?? rule.start)) continue
      const jobs = team.tapd!.outbound
      const existing = jobs.find(job => job.taskId === task.id && job.ruleId === rule.id)
      if (existing) {
        existing.fields = [...new Set([...existing.fields, ...fields])]
        Object.assign(existing, { actorId: actor, revision: existing.revision + 1, nextAt: Date.now(), attempts: 0, error: undefined })
      } else if (jobs.length < maxOutbound) {
        jobs.push({ id: randomUUID(), ruleId: rule.id, taskId: task.id, actorId: actor, kind, fields, revision: 1, attempts: 0, nextAt: Date.now() })
      } else {
        rule.error = 'TAPD 写回队列已满。请处理现有待同步任务后重试编辑。'
      }
    }
  }

  webhook(id: string) {
    if (!this.vault || !this.origin) return
    const state = this.host.read()
    const team = state.teams.find(item => item.tapd?.rules.some(rule => rule.id === id))
    const rule = team?.tapd?.rules.find(item => item.id === id)
    if (!team || !rule?.webhook || !receives(rule.direction) || !inScope(state, team, rule)) return
    try {
      return { projectId: rule.projectId, secret: this.vault.open(rule.webhook, context(team.id, rule.id, 'webhook')) }
    } catch { return }
  }

  ingest(id: string, event: TapdWebhookEvent) {
    const current = this.host.read()
    const team = current.teams.find(item => item.tapd?.rules.some(rule => rule.id === id))
    const rule = team?.tapd?.rules.find(item => item.id === id)
    if (!team || !rule || !receives(rule.direction) || rule.projectId !== event.projectId || !inScope(current, team, rule)) return false
    const key = id + ':' + event.receipt
    if (team.tapd!.receipts.includes(key)) return true
    requireTapd(team.tapd!.deliveries.length < maxDeliveries, 'TAPD 事件队列暂时已满。')
    return this.host.write(state => {
      const integration = state.teams.find(item => item.id === team.id)!.tapd!
      integration.deliveries.push({ id: randomUUID(), ruleId: id, event, attempts: 0, nextAt: Date.now() })
      integration.receipts = [...integration.receipts.slice(-1999), key]
      return true
    })
  }

  private async workflow(team: Team, instance: Instance, projectId: string, kind: TapdKind, credentials: TapdCredentials,
    required = false): Promise<Record<string, string>> {
    const key = [team.id, instance.id, projectId, kind].join('/')
    const saved = this.labels.get(key)
    if (saved && saved.expires > Date.now()) return saved.value
    try {
      const value = await this.api.statuses(credentials, projectId, kind)
      if (this.labels.size > 500) this.labels.clear()
      this.labels.set(key, { value, expires: Date.now() + 5 * 60_000 })
      return value
    } catch (error) {
      if (required) throw error
      return {}
    }
  }

  private ownerTarget(state: State, team: Team, item: Import | Rule) {
    if (!inScope(state, team, item)) return
    return team.tapd!.instances.find(instance => instance.id === item.instanceId)
  }

  private updateFromTapd(state: State, team: Team, target: Destination, item: TapdRemoteItem,
    labels: Record<string, string>, rule?: Rule, intake = false) {
    if (!rule || item.secret) return applyTapdItem(state, target.spaceId, this.host.scope(state, team, target.ownerId), item, labels)
    const reference = tapdReference(rule.projectId, item.kind, item.id)
    const token = tapdCreationToken(item.description)
    const creator = token && team.tapd!.outbound.find(job => job.id === token && job.ruleId === rule.id && job.kind === item.kind && job.create)
    const local = creator && writableTask(state, rule.spaceId, creator.taskId)
    if (local && !local.external && !tapdMirroredTask(state, rule.spaceId, reference.id, rule.mirrors)) local.external = reference
    const task = tapdMirroredTask(state, rule.spaceId, reference.id, rule.mirrors)
    const protection = task && team.tapd!.outbound.find(job => job.ruleId === rule.id && job.taskId === task.id)?.fields
    return applyTapdItem(state, rule.spaceId, this.host.scope(state, team, rule.ownerId), item, labels, rule.mirrors, protection, { intake })
  }

  private async readPage(team: Team, instance: Instance, target: Destination, page: Page, since?: number) {
    const credentials = this.credentials(team, instance)
    const result = await this.api.items(credentials, target.projectId, page.kind, { cursor: page.cursor, since })
    const labels = result.items.length ? await this.workflow(team, instance, target.projectId, page.kind, credentials) : {}
    return { ...result, labels, next: nextPage(page, result.nextCursor) }
  }

  private async pull(work: Work, team: Team) {
    const integration = team.tapd!
    const importing = work.kind === 'import'
    const target = importing ? integration.imports.find(item => item.id === work.id) : integration.rules.find(rule => rule.id === work.id)
    if (!target) return
    const instance = this.ownerTarget(this.host.read(), team, target)
    requireTapd(instance, unavailable)
    if ('page' in target && target.ruleId) {
      const ownerRule = integration.rules.find(rule => rule.id === target.ruleId)
      requireTapd(ownerRule && inScope(this.host.read(), team, ownerRule), unavailable)
    }
    const sync = 'poll' in target ? target : undefined
    const window = sync && (sync.poll.window ?? { until: Date.now(), page: { kind: 'story' as const } })
    const page = 'page' in target ? target.page : window!.page
    const read = await this.readPage(team, instance, target, page, sync ? Math.max(sync.start, sync.poll.watermark - pollInterval) : undefined)
    this.host.write(state => {
      const live = state.teams.find(candidate => candidate.id === team.id)
      if (!live?.tapd) return
      const job = importing ? live.tapd.imports.find(item => item.id === work.id) : undefined
      const rule = live.tapd.rules.find(item => item.id === (importing ? job?.ruleId : work.id))
      const dest = importing ? job : rule
      if (!dest || !importing && rule && !receives(rule.direction) ||
        this.ownerTarget(state, live, dest)?.credential !== instance.credential ||
        job?.ruleId && (!rule || !inScope(state, live, rule))) return
      for (const item of read.items) {
        if (window && item.modifiedAt > window.until) continue
        const status = this.updateFromTapd(state, live, dest, item, read.labels, rule, !importing)
        if (job) job[status]++
      }
      if (job) {
        job.status = read.next ? 'running' : 'complete'
        job.page = read.next ?? job.page
        Object.assign(job, { nextAt: Date.now(), attempts: 0, error: undefined })
      } else if (rule && window) {
        if (read.next) rule.poll.window = { until: window.until, page: read.next }
        else {
          rule.poll.window = undefined
          rule.poll.watermark = window.until
          rule.lastRunAt = Date.now()
        }
        Object.assign(rule.poll, { nextAt: Date.now() + (read.next ? 0 : pollInterval), attempts: 0 })
        rule.error = undefined
      }
    })
  }

  private async receive(work: Work, team: Team) {
    const current = team.tapd!.deliveries.find(item => item.id === work.id)
    const rule = current && team.tapd!.rules.find(item => item.id === current.ruleId)
    if (!current || !rule) return
    const instance = this.ownerTarget(this.host.read(), team, rule)
    requireTapd(instance, unavailable)
    const { event } = current
    const credentials = this.credentials(team, instance)
    const item = await this.api.get(credentials, rule.projectId, event.kind, event.itemId)
    if (!item && event.action !== 'delete') throw new TapdApiError(503, 'TAPD 事件中的工作项尚不可读取，将自动重试。', true)
    const labels = item ? await this.workflow(team, instance, rule.projectId, item.kind, credentials) : {}
    this.host.write(state => {
      const live = state.teams.find(value => value.id === team.id)
      const target = live?.tapd?.rules.find(value => value.id === rule.id)
      if (!live?.tapd || !target || !receives(target.direction) ||
        this.ownerTarget(state, live, target)?.credential !== instance.credential) return
      if (item && (item.modifiedAt >= target.start || !!target.mirrors[tapdReference(item.projectId, item.kind, item.id).id])) {
        this.updateFromTapd(state, live, target, item, labels, target, true)
      } else if (!item && event.action === 'delete' && event.createdAt >= target.start) {
        const id = tapdReference(target.projectId, event.kind, event.itemId).id
        const mirror = target.mirrors[id]
        const task = mirror && writableTask(state, target.spaceId, mirror.taskId)
        if (task && event.createdAt >= mirror.modifiedAt) {
          const owner = this.host.scope(state, live, target.ownerId)
          const actor = { ...owner, actorId: 'tapd:' + target.projectId, actorName: 'TAPD' }
          applyProject(state.project!, actor, { type: 'task.archive', id: task.id, archived: true })
        }
      }
      live.tapd.deliveries = live.tapd.deliveries.filter(value => value.id !== current.id)
      target.lastRunAt = Date.now()
    })
  }

  private exportContext(state: State, teamId: string, jobId: string) {
    const team = state.teams.find(value => value.id === teamId)
    const job = team?.tapd?.outbound.find(value => value.id === jobId)
    const rule = job && team?.tapd?.rules.find(value => value.id === job.ruleId)
    const instance = team && rule && this.ownerTarget(state, team, rule)
    const task = rule && job && writableTask(state, rule.spaceId, job.taskId)
    if (!team || !job || !rule || !sends(rule.direction) || !instance || !task ||
      !spaceAllows(state, team, job.actorId, rule.spaceId, false) || tapdTaskKind(task, rule.projectId) !== job.kind) return
    return { team, job, rule, instance, task }
  }

  private async recoverCreate(credentials: TapdCredentials, rule: Rule, job: Outbound) {
    if (!job.create) return
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const list = await this.api.items(credentials, rule.projectId, job.kind, { since: job.create.since, cursor })
      const item = list.items.find(value => tapdCreationToken(value.description) === job.id)
      if (item || !list.nextCursor) return item
      cursor = list.nextCursor
    }
    throw new Error('TAPD 项目中待确认的记录过多，请稍后重试，以避免重复建单。')
  }

  private async send(work: Work) {
    const active = this.exportContext(this.host.read(), work.teamId, work.id)
    if (!active) {
      this.host.write(state => {
        const integration = state.teams.find(value => value.id === work.teamId)?.tapd
        if (integration) integration.outbound = integration.outbound.filter(job => job.id !== work.id)
      })
      return
    }
    const { team, job, rule, instance, task } = active
    const credentials = this.credentials(team, instance)
    const linked = task.external && parseTapdItemId(task.external.id)
    let result = linked ? await this.api.get(credentials, rule.projectId, job.kind, linked.id)
      : await this.recoverCreate(credentials, rule, job)
    requireTapd(!linked || result, '已关联的 TAPD 工作项不可访问，任务仍保留在本地。')
    requireTapd(!result?.secret, 'TAPD 工作项已设为保密，已停止写回。')
    const labels = job.fields.includes('status') ? await this.workflow(team, instance, rule.projectId, job.kind, credentials, !!result) : {}
    const group: TaskStatusGroup = taskStatusGroup(task, projectConfig(this.host.read().project!, rule.spaceId))
    const status = job.fields.includes('status') ? mappedTapdStatus(group, labels, result?.status) : undefined
    const live = this.exportContext(this.host.read(), work.teamId, work.id)
    if (!live || live.instance.credential !== instance.credential || live.job.revision !== job.revision) return
    if (result) {
      const changes: { id: string; title?: string; description?: string; status?: string } = { id: result.id }
      if (job.fields.includes('title') && result.title !== task.title) changes.title = task.title
      if (job.fields.includes('description') && tapdDescription(result.description).trim() !== task.description.trim()) {
        const token = tapdCreationToken(result.description)
        changes.description = tapdOutboundHtml(task.description, token ? tapdCreationMarker(token) : undefined)
      }
      if (status && status !== result.status) changes.status = status
      if (Object.keys(changes).length > 1) result = await this.api.write(credentials, rule.projectId, job.kind, changes)
      if (!status && job.fields.includes('status') && linked) {
        throw new Error('TAPD 工作流没有对应的状态。请核对目标项目的状态设置后重试。')
      }
    } else {
      if (job.create && Date.now() - job.create.since < 15_000) throw new TapdApiError(503, '正在确认 TAPD 是否已建单。', true)
      this.host.write(state => {
        const current = this.exportContext(state, work.teamId, work.id)
        requireTapd(current, '同步链路已更新。')
        current.job.create = { since: Math.floor(Date.now() / 1000) * 1000 }
      })
      try {
        result = await this.api.write(credentials, rule.projectId, job.kind, {
          title: task.title, description: tapdOutboundHtml(task.description, tapdCreationMarker(job.id)), status,
        })
      } catch (error) {
        // A rejected request may be corrected. An ambiguous result must be found before another create.
        if (error instanceof TapdApiError && !error.retryable) this.host.write(state => {
          const current = this.exportContext(state, work.teamId, work.id)
          if (current) current.job.create = undefined
        })
        throw error
      }
    }
    const item = result
    this.host.write(state => {
      const current = this.exportContext(state, work.teamId, work.id)
      if (!current || current.instance.credential !== instance.credential) return
      const external = tapdReference(rule.projectId, item.kind, item.id)
      const duplicate = tapdMirroredTask(state, current.rule.spaceId, external.id, current.rule.mirrors)
      requireTapd(!duplicate || duplicate.id === current.task.id, 'TAPD 工作项已关联其他任务。')
      current.task.external = external
      this.updateFromTapd(state, current.team, current.rule, item, labels, current.rule)
      if (current.job.revision === job.revision) current.team.tapd!.outbound = current.team.tapd!.outbound.filter(value => value.id !== job.id)
      current.rule.lastRunAt = Date.now()
    })
  }

  private failed(work: Work, error: unknown) {
    const failure = message(error)
    const retry = error instanceof TapdApiError && error.retryable
    this.host.write(state => {
      const integration = state.teams.find(value => value.id === work.teamId)?.tapd
      if (!integration) return
      if (work.kind === 'import') {
        const job = integration.imports.find(value => value.id === work.id)
        if (!job) return
        job.error = failure
        job.attempts++
        if (retry && job.attempts < 5) job.nextAt = Date.now() + delay(job.attempts)
        else job.status = 'failed'
      } else if (work.kind === 'poll') {
        const rule = integration.rules.find(value => value.id === work.id)
        if (!rule) return
        rule.error = failure
        rule.poll.attempts++
        rule.poll.nextAt = Date.now() + (retry ? delay(rule.poll.attempts) : 5 * pollInterval)
      } else if (work.kind === 'delivery') {
        const job = integration.deliveries.find(value => value.id === work.id)
        if (!job) return
        job.attempts++
        if (retry && job.attempts < 5) job.nextAt = Date.now() + delay(job.attempts)
        else {
          integration.deliveries = integration.deliveries.filter(value => value.id !== job.id)
          const rule = integration.rules.find(value => value.id === job.ruleId)
          if (rule) rule.error = failure
        }
      } else {
        const job = integration.outbound.find(value => value.id === work.id)
        if (!job) return
        job.attempts++
        if (retry && job.attempts < 5) job.nextAt = Date.now() + delay(job.attempts)
        else job.error = failure
      }
    })
  }

  async process() {
    if (!this.vault || this.busy) return false
    const state = this.host.read()
    const jobs: Work[] = []
    for (const team of state.teams) {
      const integration = team.tapd
      if (!integration) continue
      for (const item of integration.imports) {
        if (item.status === 'queued' || item.status === 'running') jobs.push({ teamId: team.id, id: item.id, nextAt: item.nextAt, kind: 'import' })
      }
      for (const item of integration.deliveries) jobs.push({ teamId: team.id, id: item.id, nextAt: item.nextAt, kind: 'delivery' })
      for (const item of integration.outbound) {
        if (!item.error) jobs.push({ teamId: team.id, id: item.id, nextAt: item.nextAt, kind: 'outbound' })
      }
      for (const rule of integration.rules) {
        if (receives(rule.direction) && inScope(state, team, rule)) jobs.push({ teamId: team.id, id: rule.id, nextAt: rule.poll.nextAt, kind: 'poll' })
      }
    }
    const work = jobs.filter(item => item.nextAt <= Date.now()).sort((a, b) => a.nextAt - b.nextAt)[0]
    if (!work) return false
    this.busy = true
    try {
      const team = state.teams.find(value => value.id === work.teamId)!
      if (work.kind === 'outbound') await this.send(work)
      else if (work.kind === 'delivery') await this.receive(work, team)
      else await this.pull(work, team)
    } catch (error) { this.failed(work, error) }
    finally { this.busy = false }
    return true
  }
}
