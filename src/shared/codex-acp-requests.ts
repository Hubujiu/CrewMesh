import type { CodexApprovalDecision, CodexApprovalRequest, CodexPermissionGrant, CodexUserInputRequest } from './assistant.js'
import { asObject, asString } from './codex-app-server.js'
import type { JsonObject } from './codex-app-server.js'

const bounded = (value: unknown): value is string => typeof value === 'string' && value.length <= 8192
const short = (value: unknown): value is string => bounded(value) && value.length > 0
const clean = (value: unknown): value is string => short(value) && !/[\x00-\x1f\x7f]/.test(value)
const absolute = (value: unknown): value is string => clean(value) && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(value)
const keys = (value: unknown, allowed: string[]): value is JsonObject => !!asObject(value) && Object.keys(value as object).every(key => allowed.includes(key))
const list = (value: unknown): value is unknown[] | undefined | null => value == null || (Array.isArray(value) && value.length <= 100)

export type CodexAnswers = Record<string, { answers: string[] }>
export type ApprovalAnswer = { decision?: CodexApprovalDecision; grantIds?: string[] }

export function userInput(id: string, params: JsonObject): CodexUserInputRequest | undefined {
  const questions = params.questions
  if (!short(params.itemId) || !Array.isArray(questions) || !questions.length || questions.length > 20) return
  if (!questions.every(q => q && short(q.id) && short(q.header) && short(q.question) &&
    (q.options == null || (Array.isArray(q.options) && q.options.length <= 20 && q.options.every((o: unknown) => {
      const option = asObject(o)
      return short(option?.label) && bounded(option?.description)
    }))) &&
    (q.isOther === undefined || typeof q.isOther === 'boolean') && (q.isSecret === undefined || typeof q.isSecret === 'boolean'))) return
  return { id, questions: questions.map(({ id, header, question, options, isOther, isSecret }) => ({ id, header, question, options: options ?? undefined, isOther, isSecret })) }
}

function pathLabel(path: unknown): string | undefined {
  const entry = asObject(path)
  if (entry?.type === 'path' && keys(entry, ['type', 'path']) && absolute(entry.path)) return entry.path
  if (entry?.type === 'glob_pattern' && keys(entry, ['type', 'pattern']) && clean(entry.pattern)) return `Glob: ${entry.pattern}`
  if (entry?.type !== 'special' || !keys(entry, ['type', 'value'])) return
  const value = asObject(entry.value)
  const kind = asString(value?.kind)
  if (kind && ['root', 'minimal', 'tmpdir', 'slash_tmp'].includes(kind) && keys(value, ['kind'])) return `Special: ${kind}`
  if (kind === 'project_roots' && keys(value, ['kind', 'subpath']) && (value.subpath == null ||
    (clean(value.subpath) && !/^(?:[A-Za-z]:[\\/]|[\\/])/.test(value.subpath) && !value.subpath.split(/[\\/]/).includes('..')))) {
    return `Special: project_roots${value.subpath ? ` / ${value.subpath}` : ''}`
  }
}

const decisions: CodexApprovalDecision[] = ['accept', 'acceptForSession', 'decline', 'cancel']

export interface NativeApproval {
  request: CodexApprovalRequest
  reply: (answer: ApprovalAnswer) => JsonObject
}

function permissionApproval(id: string, params: JsonObject): NativeApproval | undefined {
  const { cwd, itemId, threadId, turnId, reason, environmentId, startedAtMs, permissions } = params
  if (!keys(params, ['cwd', 'environmentId', 'itemId', 'permissions', 'reason', 'startedAtMs', 'threadId', 'turnId']) ||
    !absolute(cwd) || !clean(itemId) || !clean(threadId) || !clean(turnId) ||
    (reason != null && reason !== '' && !clean(reason)) || (environmentId != null && !clean(environmentId)) ||
    (startedAtMs !== undefined && !Number.isSafeInteger(startedAtMs)) || !keys(permissions, ['network', 'fileSystem'])) return
  const grants: CodexPermissionGrant[] = []
  const limitations: string[] = []
  const originals = new Map<string, { source: 'network' | 'read' | 'write' | 'entries'; value: unknown }>()
  function add(kind: CodexPermissionGrant['kind'], target: string, source: 'network' | 'read' | 'write' | 'entries', value: unknown): void {
    const id = `grant-${grants.length}`
    grants.push({ id, kind, target })
    originals.set(id, { source, value })
  }
  const { network, fileSystem: fs } = permissions
  if (network != null) {
    if (!keys(network, ['enabled']) || (network.enabled != null && typeof network.enabled !== 'boolean')) return
    if (network.enabled === true) add('network', 'Full network access (all hosts)', 'network', true)
  }
  const entries: JsonObject[] = []
  let depth: unknown
  if (fs != null) {
    if (!keys(fs, ['read', 'write', 'entries', 'globScanMaxDepth']) || !list(fs.read) || !list(fs.write) || !list(fs.entries) ||
      (fs.globScanMaxDepth != null && (typeof fs.globScanMaxDepth !== 'number' || !Number.isSafeInteger(fs.globScanMaxDepth) || fs.globScanMaxDepth < 1))) return
    depth = fs.globScanMaxDepth
    for (const kind of ['read', 'write'] as const) {
      const paths = fs[kind]
      if (!list(paths)) return
      for (const path of paths ?? []) { if (!absolute(path)) return; add(kind, path, kind, path) }
    }
    for (const entry of fs.entries ?? []) {
      if (!keys(entry, ['access', 'path']) || (entry.access !== 'read' && entry.access !== 'write' && entry.access !== 'deny')) return
      const label = pathLabel(entry.path)
      if (!label) return
      entries.push(entry)
      if (entry.access === 'deny') limitations.push(`Denied: ${label}`)
      else add(entry.access, label, 'entries', entry)
    }
    if (depth != null) limitations.push(`Glob scan maximum depth: ${depth}`)
  }
  if (!grants.length || grants.length > 100 || limitations.length > 100) return
  return {
    request: { id, kind: 'permissions', choices: decisions, cwd, reason: asString(reason) || undefined,
      environmentId: asString(environmentId), grants, limitations: limitations.length ? limitations : undefined },
    reply({ decision, grantIds = [] }) {
      const selected = (decision === 'accept' || decision === 'acceptForSession') && Array.isArray(grantIds) &&
        grantIds.length <= grants.length && new Set(grantIds).size === grantIds.length && grantIds.every(id => originals.has(id))
        ? grantIds.map(id => originals.get(id)!) : []
      const permissions: JsonObject = {}
      if (selected.some(item => item.source === 'network')) permissions.network = { enabled: true }
      const fileSystem: JsonObject = {}
      for (const key of ['read', 'write'] as const) {
        const values = selected.filter(item => item.source === key).map(item => item.value)
        if (values.length) fileSystem[key] = values
      }
      const selectedEntries = new Set(selected.filter(item => item.source === 'entries').map(item => item.value))
      if (Object.keys(fileSystem).length || selectedEntries.size) {
        const kept = entries.filter(entry => entry.access === 'deny' || selectedEntries.has(entry))
        if (kept.length) fileSystem.entries = kept
        if (depth != null) fileSystem.globScanMaxDepth = depth
        permissions.fileSystem = fileSystem
      }
      return { result: { permissions, scope: decision === 'acceptForSession' && selected.length ? 'session' : 'turn' } }
    },
  }
}

export function nativeApproval(id: string, method: string, params: JsonObject, item?: JsonObject): NativeApproval | undefined {
  if (method === 'item/permissions/requestApproval') return permissionApproval(id, params)
  const isCommand = method === 'item/commandExecution/requestApproval'
  if ((!isCommand && method !== 'item/fileChange/requestApproval') || !short(params.itemId)) return
  const available = params.availableDecisions
  const choices = isCommand && Array.isArray(available) ? decisions.filter(decision => available.includes(decision)) : decisions
  const network = asObject(params.networkApprovalContext)
  const command = params.command || item?.command
  const cwd = params.cwd ?? item?.cwd
  const changes = Array.isArray(item?.changes) ? item.changes.map(change => asObject(change)?.path) : []
  const paths = changes.length && changes.length <= 100 && changes.every(short) ? changes : undefined
  if (paths && short(params.grantRoot) && !paths.includes(params.grantRoot)) paths.push(params.grantRoot)
  if (!choices.length || (params.networkApprovalContext != null && (!network || !short(network.host))) ||
    (params.command != null && !bounded(params.command)) || (isCommand && !network && !short(command)) || (!isCommand && !paths) ||
    (params.grantRoot != null && !short(params.grantRoot)) || (params.reason != null && !bounded(params.reason)) ||
    (cwd != null && !short(cwd)) || (network?.protocol != null && !short(network.protocol))) return
  return {
    request: { id, kind: network ? 'network' : isCommand ? 'command' : 'file', choices, command: asString(command), cwd: asString(cwd),
      reason: asString(params.reason) || undefined, paths, host: asString(network?.host), protocol: asString(network?.protocol) },
    reply({ decision }) {
      if (!decision || !choices.includes(decision)) decision = choices.find(choice => choice === 'decline' || choice === 'cancel')
      return decision ? { result: { decision } } : { error: { code: -32603, message: 'Approval declined' } }
    },
  }
}

export function declinedNativeRequest(method: string): JsonObject {
  if (method === 'item/tool/requestUserInput') return { result: { answers: {} } }
  if (method === 'item/permissions/requestApproval') return { result: { permissions: {}, scope: 'turn' } }
  if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') return { result: { decision: 'decline' } }
  return { error: { code: -32601, message: 'Unsupported Codex client request' } }
}
