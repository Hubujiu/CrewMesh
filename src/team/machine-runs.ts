import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { MachineRunJob, MachineRunStatus } from '../shared/machines.js'
import { machineRunLeaseMs } from '../shared/machines.js'
import type { RuntimeId } from '../shared/assistant.js'
import type { MachineApproval, PairedConversationOptions } from '../shared/conversation-execution.js'

export type RunStatus = MachineRunStatus
export interface MachineRunRecord {
  id: string; organizationId: string; ownerId: string; machineId: string; agentId: string; agentName: string; prompt: string
  status: RunStatus; createdAt: number; updatedAt: number; output?: string; leaseDigest?: string; tokenDigest?: string; leaseUntil?: number; finished?: boolean; requestId?: string; requestFingerprint?: string; chatId?: string; turnId?: string; operationId?: string; operationSince?: number
  conversationExecution?: { files: import('../shared/assistant.js').ConversationAttachment[]; git?: import('../shared/conversation-execution.js').ConversationGitContext; options?: PairedConversationOptions; approvals?: MachineApproval[]; progressRevision?: number; cliSpaceId?: string }
  skillPackageStamp?: string
  assignmentRunId?: string
  runtimeId?: RuntimeId
  crew?: { executionId: string; nodeId: string; fileIds?: string[]; gitPrepared?: boolean }
  crewRetries?: number
}
export function isMachineWorkflow(run: MachineRunRecord): boolean {
  return !!(run.operationId || run.assignmentRunId || run.crew)
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export function needsRunExpiry(run: MachineRunRecord, eligible: (run: MachineRunRecord) => boolean, now = Date.now()) {
  return (run.status === 'queued' || run.status === 'running') && (!eligible(run) || (run.status === 'running' && (run.leaseUntil ?? 0) <= now))
}
export function expireRuns(runs: MachineRunRecord[], eligible: (run: MachineRunRecord) => boolean) {
  const now = Date.now()
  for (const run of runs) if (needsRunExpiry(run, eligible, now)) {
    run.status = 'interrupted'; run.updatedAt = now
  }
}
export function createRun(runs: MachineRunRecord[], input: Omit<MachineRunRecord, 'id' | 'status' | 'createdAt' | 'updatedAt'>) {
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 32000 || input.prompt.includes('\0')) throw new Error('提示词无效。')
  if (runs.filter(r => r.ownerId === input.ownerId && (r.status === 'queued' || r.status === 'running')).length >= 20) throw new Error('运行队列已满。')
  const now = Date.now(), run: MachineRunRecord = { ...input, id: randomUUID(), status: 'queued', createdAt: now, updatedAt: now }
  runs.push(run)
  const owned = runs.filter(r => r.ownerId === input.ownerId && r.status !== 'queued' && r.status !== 'running').sort ( (a,b) => b.updatedAt - a.updatedAt )
  const remove = new Set(owned.slice(100).map(r => r.id)); for (let i = runs.length - 1; i >= 0; i--) if (remove.has(runs[i].id)) runs.splice(i, 1)
  return { id: run.id }
}
export function claimRun(runs: MachineRunRecord[], machineId: string, tokenDigest: string, config: (run: MachineRunRecord) => Omit<MachineRunJob, 'id' | 'lease' | 'prompt'> & { prompt?: string },
  allowWorkflows = true, canClaim: (run: MachineRunRecord) => boolean = () => true) {
  if (runs.some(r => r.machineId === machineId && r.status === 'running')) return { job: null }
  const run = runs.find(r => r.machineId === machineId && r.status === 'queued' && (allowWorkflows || !isMachineWorkflow(r)) && canClaim(r))
  if (!run) return { job: null }
  const portable = config(run), lease = randomBytes(32).toString('base64url'), now = Date.now()
  run.status = 'running'; run.updatedAt = now; run.leaseUntil = now + machineRunLeaseMs; run.leaseDigest = hash(lease); run.tokenDigest = tokenDigest
  return { job: { id: run.id, lease, ...portable, prompt: portable.prompt ?? run.prompt } }
}
export function leaseMatches(run: MachineRunRecord | undefined, machineId: string, tokenDigest: string, lease: unknown) {
  return !!run && run.machineId === machineId && run.tokenDigest === tokenDigest && typeof lease === 'string' && /^[A-Za-z0-9_-]{43}$/.test(lease) && run.leaseDigest === hash(lease)
}
export function runView({ id, machineId, agentId, agentName, prompt, status, createdAt, updatedAt, output }: MachineRunRecord) {
  return { id, machineId, agentId, agentName, prompt, status, createdAt, updatedAt, output }
}
export function runViews(runs: MachineRunRecord[], organizationId: string, ownerId: string) {
  const owned = runs.filter(r => r.organizationId === organizationId && r.ownerId === ownerId).sort((a, b) => b.createdAt - a.createdAt)
  const active = owned.filter(r => r.status === 'queued' || r.status === 'running')
  const recent = owned.filter(r => r.status !== 'queued' && r.status !== 'running').slice(0, 100)
  return [...active, ...recent].sort((a, b) => b.createdAt - a.createdAt).map(r => {
    const { output: _output, prompt, ...summary } = runView(r)
    return { ...summary, promptPreview: prompt.slice(0, 240) }
  })
}
