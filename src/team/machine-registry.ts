import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { MachineAccessSettings, MachineCredential, MachineRegistration, MachineVisibility, TeamMachine } from '../shared/machines.js'
import type { RuntimeId } from '../shared/assistant.js'
import type { PairedRuntimeCatalogs } from '../shared/conversation-execution.js'

export interface MachineRecord extends MachineAccessSettings {
  id: string; organizationId: string; ownerId: string; name: string; visibility: MachineVisibility
  platform: string; architecture: string; codexVersion?: string; registeredAt: number; lastSeenAt: number
  disconnectedAt?: number; offline?: boolean; acceptsRuns?: boolean; tokenDigest: string; runtimes?: RuntimeId[]; conversationRuns?: true
  deviceDigest?: string; timeZone?: string
  conversationCatalogs?: PairedRuntimeCatalogs
  conversationModelTuning?: true
  runtimeProbing?: true
}
export interface MachinePairTicket { codeDigest: string; organizationId: string; ownerId: string; machineId?: string; expiresAt: number }
export interface MachineRegistryState { machines?: MachineRecord[]; tickets?: MachinePairTicket[] }
export class MachineAuthorizationError extends Error {}

type CanOwn = (organizationId: string, accountId: string, machine?: MachineRecord) => boolean
export interface MachineEnrollment { code: string; name: string; platform: string; architecture: string; codexVersion?: string }
export interface MachineHeartbeat { acceptsRuns?: boolean; offline?: boolean; name?: string; platform?: string; architecture?: string; codexVersion?: string; runtimes?: RuntimeId[]; conversationRuns?: boolean; conversationCatalogs?: PairedRuntimeCatalogs; conversationModelTuning?: true }
const HEARTBEAT_MS = 30_000
export const ONLINE_MS = HEARTBEAT_MS * 3
const PAIR_MS = 10 * 60_000
const machineTokenPattern = /^mach_[A-Za-z0-9_-]{43}$/
export const machineTokenDigest = (value: string) => createHash('sha256').update(value).digest('hex')

export function machineAllowsOrganization(machine: MachineRecord, organizationId: string): boolean {
  return machine.deviceDigest
    ? machine.allowedOrganizationId == null || machine.allowedOrganizationId === organizationId
    : machine.organizationId === organizationId
}
function field(value: unknown, label: string, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new Error(`Invalid ${label}`)
  return value.trim()
}
function metadata(body: Partial<MachineEnrollment>, required: boolean) {
  const result: { name?: string; platform?: string; architecture?: string; codexVersion?: string } = {}
  for (const key of ['name', 'platform', 'architecture', 'codexVersion'] as const) {
    if (body[key] !== undefined || (required && key !== 'codexVersion')) result[key] = field(body[key], key, key === 'name' ? 128 : 64)
  }
  return result
}
export function issueMachinePair(registry: MachineRegistryState, organizationId: string, ownerId: string, machineId?: string): { code: string; expiresAt: number } {
  field(organizationId, 'organization'); field(ownerId, 'owner')
  if (machineId !== undefined && !registry.machines?.some(m => m.id === machineId && machineAllowsOrganization(m, organizationId) && m.ownerId === ownerId)) throw new Error('Machine not found')
  const now = Date.now(), expiresAt = now + PAIR_MS, code = randomBytes(24).toString('base64url')
  registry.tickets = (registry.tickets ?? []).filter(t => t.expiresAt > now && !(t.organizationId === organizationId && t.ownerId === ownerId && t.machineId === machineId))
  registry.tickets.push({ codeDigest: machineTokenDigest(code), organizationId, ownerId, machineId, expiresAt })
  return { code, expiresAt }
}
export function enrollMachine(registry: MachineRegistryState, body: MachineEnrollment, canOwn: CanOwn): MachineCredential {
  if (!body || typeof body.code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(body.code)) throw new Error('Invalid pairing code')
  const index = (registry.tickets ?? []).findIndex(t => t.codeDigest === machineTokenDigest(body.code))
  if (index < 0) throw new Error('Invalid pairing code')
  const ticket = registry.tickets![index]
  if (ticket.expiresAt <= Date.now() || !canOwn(ticket.organizationId, ticket.ownerId)) throw new Error('Invalid pairing code')
  const values = metadata(body, true)
  const existing = ticket.machineId && registry.machines?.find(m => m.id === ticket.machineId && machineAllowsOrganization(m, ticket.organizationId) && m.ownerId === ticket.ownerId)
  if (ticket.machineId && !existing) throw new Error('Machine not found')
  const token = `mach_${randomBytes(32).toString('base64url')}`, now = Date.now()
  const machine: MachineRecord = { ...(existing || {}), id: existing ? existing.id : randomUUID(), organizationId: existing ? existing.organizationId : ticket.organizationId,
    ownerId: ticket.ownerId, name: existing ? existing.name : values.name!, platform: values.platform!, architecture: values.architecture!, codexVersion: values.codexVersion,
    visibility: existing ? existing.visibility : 'private', registeredAt: existing ? existing.registeredAt : now, lastSeenAt: now, tokenDigest: machineTokenDigest(token),
    disconnectedAt: undefined, offline: undefined, acceptsRuns: undefined, runtimes: undefined, conversationRuns: undefined, conversationCatalogs: undefined, conversationModelTuning: undefined }
  registry.machines ??= []
  if (existing) registry.machines.splice(registry.machines.indexOf(existing), 1, machine)
  else registry.machines.push(machine)
  registry.tickets!.splice(index, 1)
  return { machineId: machine.id, token, heartbeatMs: HEARTBEAT_MS }
}

export function registerMachine(registry: MachineRegistryState, organizationId: string, ownerId: string, body: MachineRegistration, canOwn: CanOwn): MachineCredential {
  if (!body || typeof body.deviceKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.deviceKey) ||
      (body.previousToken !== undefined && (typeof body.previousToken !== 'string' || !machineTokenPattern.test(body.previousToken))) ||
      (body.reconnect !== undefined && typeof body.reconnect !== 'boolean')) throw new Error('本机登记信息无效。')
  const values = metadata(body, true)
  const timeZone = body.timeZone === undefined ? undefined : field(body.timeZone, 'time zone', 64)
  const deviceDigest = machineTokenDigest(body.deviceKey)
  const previousDigest = body.previousToken && machineTokenDigest(body.previousToken)
  const machines = registry.machines ??= []
  const known = machines.find(machine => machine.ownerId === ownerId && machine.deviceDigest === deviceDigest)
  // Adopt a legacy record only when the account proves it holds that device's credential.
  const legacy = !known && previousDigest && machines.find(machine => !machine.deviceDigest && machine.ownerId === ownerId &&
    machine.tokenDigest === previousDigest && canOwn(machine.organizationId, ownerId))
  const existing = known || legacy || undefined
  if (existing?.disconnectedAt !== undefined && body.reconnect !== true) throw new Error('机器连接已撤销，请重新连接本机。')
  const reuseToken = !!(body.previousToken && existing && existing.tokenDigest === previousDigest && existing.disconnectedAt === undefined)
  const token = reuseToken ? body.previousToken! : `mach_${randomBytes(32).toString('base64url')}`
  const now = Date.now()
  const machine: MachineRecord = existing || {
    id: randomUUID(), organizationId, ownerId, name: values.name!, platform: values.platform!, architecture: values.architecture!,
    visibility: 'private', allowedOrganizationId: null, registeredAt: now, lastSeenAt: 0, tokenDigest: '',
  }
  if (legacy) machine.allowedOrganizationId = legacy.organizationId
  Object.assign(machine, { deviceDigest, timeZone: timeZone ?? machine.timeZone, platform: values.platform!, architecture: values.architecture! })
  if (!reuseToken) Object.assign(machine, { tokenDigest: machineTokenDigest(token), disconnectedAt: undefined,
    offline: true, acceptsRuns: false, runtimes: undefined, runtimeProbing: undefined, conversationRuns: undefined, conversationCatalogs: undefined, conversationModelTuning: undefined })
  if (!existing) machines.push(machine)
  return { machineId: machine.id, token, heartbeatMs: HEARTBEAT_MS }
}

export function heartbeatMachine(registry: MachineRegistryState, token: string, body: MachineHeartbeat, canOwn: CanOwn): { heartbeatMs: number } {
  if (typeof token !== 'string' || !machineTokenPattern.test(token)) throw new MachineAuthorizationError('Invalid machine token')
  const machine = registry.machines?.find(m => m.tokenDigest === machineTokenDigest(token))
  if (!machine || machine.disconnectedAt !== undefined || !canOwn(machine.organizationId, machine.ownerId, machine)) throw new MachineAuthorizationError('Invalid machine token')
  if (!body || (body.offline !== undefined && typeof body.offline !== 'boolean') || (body.acceptsRuns !== undefined && typeof body.acceptsRuns !== 'boolean')) throw new Error('Invalid heartbeat')
  if (body.runtimes !== undefined && (!Array.isArray(body.runtimes) || body.runtimes.length > 3 ||
    body.runtimes.some(id => id !== 'codex' && id !== 'copilot' && id !== 'pi') || new Set(body.runtimes).size !== body.runtimes.length)) {
    throw new Error('Invalid machine runtimes')
  }
  const values = metadata(body, false)
  const catalogs = body.conversationCatalogs
  let conversationCatalogs: PairedRuntimeCatalogs | undefined
  if (catalogs !== undefined) {
    if (!catalogs || typeof catalogs !== 'object' || Array.isArray(catalogs) || !body.conversationRuns ||
      Object.keys(catalogs).some(key => key !== 'codex' && key !== 'copilot' && key !== 'pi')) throw new Error('Invalid model catalogs')
    conversationCatalogs = {}
    for (const runtime of ['codex', 'copilot', 'pi'] as const) {
      const models = catalogs[runtime]
      if (!models) continue
      if (!Array.isArray(models) || models.length > 100) throw new Error('Invalid model catalog')
      const tag = (value: unknown) => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value) ? value : undefined
      conversationCatalogs[runtime] = models.map(model => ({
        id: field(model?.id, 'model id', 256), label: field(model?.label, 'model label', 160),
        ...(model.default === true ? { default: true } : {}),
        ...(runtime === 'codex' && body.conversationModelTuning === true ? {
          efforts: Array.isArray(model.efforts) ? model.efforts.slice(0, 12).map(tag).filter((item): item is string => !!item) : undefined,
          defaultEffort: tag(model.defaultEffort), fastTier: tag(model.fastTier),
        } : {}),
      }))
    }
  }
  // During startup the worker can send a heartbeat before its local Runtime probes finish.
  const probing = body.acceptsRuns === true && body.conversationRuns === true && !body.offline && body.runtimes === undefined
  const runtimes = probing ? machine.runtimes ?? [] : body.runtimes?.slice()
  Object.assign(machine, values, { offline: body.offline === true, acceptsRuns: body.offline === true ? false : body.acceptsRuns === true,
    lastSeenAt: Date.now(), runtimes, runtimeProbing: probing ? true : undefined, conversationRuns: body.conversationRuns === true ? true : undefined, conversationCatalogs,
    conversationModelTuning: conversationCatalogs && body.conversationModelTuning === true ? true : undefined })
  return { heartbeatMs: HEARTBEAT_MS }
}
export function machineViews(registry: MachineRegistryState, orgId: string, actorId: string, canOwn: CanOwn,
  canSeeSpace: (spaceId: string, ownerId: string) => boolean = () => false): TeamMachine[] {
  if (!canOwn(orgId, actorId)) return []
  const now = Date.now()
  return (registry.machines ?? []).flatMap(machine => {
    const canManage = machine.ownerId === actorId
    const allowed = machineAllowsOrganization(machine, orgId)
    if (!canManage || !machine.deviceDigest) {
      if (!allowed || !canOwn(orgId, machine.ownerId)) return []
      if (!canManage && machine.visibility !== 'organization' &&
          !(machine.visibility === 'space' && machine.spaceIds?.some(id => canSeeSpace(id, machine.ownerId)))) return []
    }
    const disconnected = machine.disconnectedAt !== undefined
    const online = !disconnected && !machine.offline && now - machine.lastSeenAt <= ONLINE_MS
    return [{ id: machine.id, name: machine.name, ownerId: machine.ownerId, visibility: machine.visibility,
      platform: machine.platform, architecture: machine.architecture, timeZone: machine.timeZone, codexVersion: machine.codexVersion,
      runtimes: machine.runtimes?.slice(), conversationRuns: machine.conversationRuns, registeredAt: machine.registeredAt, lastSeenAt: machine.lastSeenAt,
      ...(allowed && online && machine.runtimeProbing ? { runtimeProbing: true as const } : {}),
      ...(canManage && allowed && online && machine.acceptsRuns && machine.conversationCatalogs
        ? { conversationCatalogs: machine.conversationCatalogs, conversationModelTuning: machine.conversationModelTuning } : {}),
      status: disconnected ? 'disconnected' : online ? 'online' : 'offline', acceptsRuns: allowed && online && machine.acceptsRuns === true, canManage,
      ...(canManage && machine.deviceDigest ? { allowedOrganizationId: machine.allowedOrganizationId ?? null } : {}),
      ...(canManage && machine.spaceIds ? { spaceIds: machine.spaceIds.slice() } : {}),
      ...(!allowed ? { outsideAllowedOrganization: true as const } : {}),
    }]
  })
}
export function updateMachine(registry: MachineRegistryState, orgId: string, actorId: string, body: { id: string; name?: string } & MachineAccessSettings,
  canChooseOrg: (id: string) => boolean = () => false,
  canChooseSpace: (id: string, org: string | null) => boolean = () => false): void {
  const m = registry.machines?.find(item => (item.deviceDigest || item.organizationId === orgId) && item.ownerId === actorId && item.id === body.id)
  if (!m) throw new Error('Machine not found')
  const name = body.name === undefined ? undefined : field(body.name, 'name')
  updateMachineAccess(m, body, canChooseOrg, canChooseSpace, m.deviceDigest ? undefined : m.organizationId)
  if (name !== undefined) m.name = name
}

export function updateMachineAccess(access: MachineAccessSettings & { visibility: MachineVisibility }, body: MachineAccessSettings,
  canChooseOrg: (id: string) => boolean, canChooseSpace: (id: string, org: string | null) => boolean,
  fixedOrganization?: string): void {
  if (body.visibility !== undefined && body.visibility !== 'private' && body.visibility !== 'organization' && body.visibility !== 'space') throw new Error('Invalid visibility')
  if (body.allowedOrganizationId !== undefined && (fixedOrganization !== undefined || (body.allowedOrganizationId !== null &&
      (typeof body.allowedOrganizationId !== 'string' || !canChooseOrg(body.allowedOrganizationId))))) throw new Error('只能选择本人所属的组织。')
  const scope = body.allowedOrganizationId !== undefined ? body.allowedOrganizationId : fixedOrganization ?? access.allowedOrganizationId ?? null
  if (body.spaceIds !== undefined && (!Array.isArray(body.spaceIds) || body.spaceIds.some(id => typeof id !== 'string' || !canChooseSpace(id, scope)) ||
      new Set(body.spaceIds).size !== body.spaceIds.length)) throw new Error('只能选择允许组织内、本人加入的有效空间。')
  let spaceIds = body.spaceIds ?? access.spaceIds
  if (body.allowedOrganizationId !== undefined && body.spaceIds === undefined) spaceIds = spaceIds?.filter(id => canChooseSpace(id, scope))
  let visibility = body.visibility ?? access.visibility
  if (visibility === 'space' && (body.visibility !== undefined || body.spaceIds !== undefined || body.allowedOrganizationId !== undefined) &&
      !spaceIds?.some(id => canChooseSpace(id, scope))) {
    if (body.allowedOrganizationId === undefined || body.visibility === 'space') throw new Error('请至少选择一个有效空间。')
    visibility = 'private'
  }
  if (body.allowedOrganizationId !== undefined) access.allowedOrganizationId = body.allowedOrganizationId
  access.visibility = visibility
  access.spaceIds = spaceIds?.slice()
}
export function disconnectMachine(registry: MachineRegistryState, orgId: string, actorId: string, id: string): void {
  const m = registry.machines?.find(item => (item.deviceDigest || item.organizationId === orgId) && item.ownerId === actorId && item.id === id)
  if (!m) throw new Error('Machine not found')
  m.disconnectedAt = Date.now()
  registry.tickets = (registry.tickets ?? []).filter(t => !(t.ownerId === actorId && t.machineId === id))
}


export function revokeMachineOwner(registry: MachineRegistryState, orgId: string, ownerId: string): void {
  registry.tickets = (registry.tickets ?? []).filter(t => t.organizationId !== orgId || t.ownerId !== ownerId)
  const now = Date.now()
  for (const machine of registry.machines ?? []) {
    if (!machine.deviceDigest && machine.organizationId === orgId && machine.ownerId === ownerId) machine.disconnectedAt = now
  }
}

