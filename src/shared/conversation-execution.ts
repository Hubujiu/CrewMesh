import type { CodexApprovalRequest, CodexApprovalSubmission, PairedConversationOptions, RuntimeCatalogModel, RuntimeId, Turn, ConversationAttachment } from './assistant.js'
import { maxTaskCommentAttachmentBytes } from './project.js'

export type ConversationGitContext = { origin?: string; revision?: string; branch?: string; paths?: string[]; localOnly?: boolean }

export const maxConversationAttachments = 4
export const maxConversationAttachmentBytes = maxTaskCommentAttachmentBytes
export const conversationAttachmentPath = '/api/conversation-attachments'
export const machineConversationClaimPath = '/api/machines/runs/claim-with-conversations'
export const machineConfiguredConversationClaimPath = '/api/machines/runs/claim-with-conversation-options'
export const machineConversationAttachmentPath = '/api/machines/runs/conversation-attachment'
export const machineConversationApprovalPath = '/api/machines/runs/conversation-approval'
export const machineConversationPresencePath = '/api/machines/conversation-presence'

export type { PairedConversationOptions } from './assistant.js'

export type PairedRuntimeCatalogs = Partial<Record<RuntimeId, RuntimeCatalogModel[]>>
export type PairedWorkspaceScope = {
  accountId: string
  organizationId: string
  agentId?: string
  parentAgentId?: string
  assistantSpaceId?: string
}
export type MachineApproval = { request: CodexApprovalRequest; answer?: Pick<CodexApprovalSubmission, 'decision' | 'grantIds'> }

const approvalDecisions = ['accept', 'acceptForSession', 'decline', 'cancel']
const approvalFields = new Set(['id', 'kind', 'fileOperation', 'command', 'cwd', 'reason', 'paths', 'host', 'protocol', 'environmentId', 'choices', 'grants', 'limitations'])

export function validMachineApproval(value: unknown): value is CodexApprovalRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const request = value as CodexApprovalRequest
  const string = (text: unknown, limit = 4096) => typeof text === 'string' && text.length <= limit && !text.includes('\0')
  const strings = (texts: unknown) => Array.isArray(texts) && texts.length <= 64 && texts.every(item => string(item))
  return Object.keys(request).every(key => approvalFields.has(key)) &&
    !!request.id && string(request.id, 128) && ['command', 'file', 'network', 'permissions'].includes(request.kind) &&
    Array.isArray(request.choices) && request.choices.length > 0 && request.choices.length <= 4 &&
    request.choices.every(choice => approvalDecisions.includes(choice)) &&
    [request.command, request.cwd, request.reason, request.host, request.protocol, request.environmentId].every(item => item === undefined || string(item)) &&
    (request.fileOperation === undefined || request.fileOperation === 'read' || request.fileOperation === 'write') &&
    (request.paths === undefined || strings(request.paths)) && (request.limitations === undefined || strings(request.limitations)) &&
    (request.grants === undefined || Array.isArray(request.grants) && request.grants.length <= 64 && request.grants.every(grant =>
      grant && Object.keys(grant).length === 3 && !!grant.id && string(grant.id, 128) && ['network', 'read', 'write'].includes(grant.kind) && string(grant.target)))
}

export function validMachineApprovalAnswer(request: CodexApprovalRequest, answer: CodexApprovalSubmission): boolean {
  if (!request.choices.includes(answer.decision)) return false
  if (request.kind !== 'permissions' || answer.decision !== 'accept' && answer.decision !== 'acceptForSession') return answer.grantIds === undefined
  const { grantIds } = answer
  return Array.isArray(grantIds) && grantIds.length > 0 && grantIds.length <= (request.grants?.length ?? 0) &&
    new Set(grantIds).size === grantIds.length && grantIds.every(id => request.grants?.some(grant => grant.id === id))
}

export function pairedAccessModes(runtime: RuntimeId): readonly PairedConversationOptions['access'][] {
  if (runtime === 'codex') return ['read-only', 'workspace-write', 'request-approval', 'auto-review', 'full-access']
  if (runtime === 'copilot') return ['read-only', 'request-approval']
  return ['read-only']
}

export function validPairedOptions(value: unknown, runtime: RuntimeId): value is PairedConversationOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { modelId, directory, access, reasoningEffort, serviceTier } = value as PairedConversationOptions
  const validTag = (tag: unknown) => tag === undefined || runtime === 'codex' && typeof tag === 'string' && /^[a-z0-9_-]{1,64}$/i.test(tag)
  return pairedAccessModes(runtime).includes(access) &&
    (modelId == null || typeof modelId === 'string' && !!modelId.trim() && modelId.length <= 256 && !/[\x00-\x1f\x7f]/.test(modelId)) &&
    (directory === undefined || typeof directory === 'string' && !!directory.trim() && directory.length <= 2048 && !/[\x00-\x1f\x7f]/.test(directory)) &&
    validTag(reasoningEffort) && validTag(serviceTier) &&
    Object.keys(value).every(key => ['modelId', 'access', 'directory', 'reasoningEffort', 'serviceTier'].includes(key))
}

export type RunConversationOnMachine = {
  type: 'chat.runOnMachine'
  conversationId: string | null
  agentId?: string
  machineId: string
  runtimeId: RuntimeId
  builtInAssistantSpaceId?: string
  requestId: string
  prompt: string
  attachmentIds?: string[]
  git?: ConversationGitContext
  options?: PairedConversationOptions
  confirmFullAccess?: true
}

export function conversationRuntime(value: unknown): value is RuntimeId {
  return value === 'codex' || value === 'pi' || value === 'copilot'
}

export function conversationGitOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 512 || /[\s\\]/.test(value)) return
  const scp = /^git@([a-z0-9.-]+):([a-z0-9._/-]+)$/i.exec(value)
  try {
    const url = new URL(scp ? 'https://' + scp[1] + '/' + scp[2] : value)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname === '/') return
    return url.origin + url.pathname.replace(/\.git\/?$/, '').replace(/\/$/, '')
  } catch { return undefined }
}

export function conversationGitPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && /^[^:/\\\x00-\x1f\x7f][^:\\\x00-\x1f\x7f]*$/.test(value) &&
    value.split('/').every(part => part !== '.' && part !== '..' && part.toLowerCase() !== '.git' && !!part)
}

export function runConversationAttachments(turns: readonly Turn[], current: readonly ConversationAttachment[] = []): ConversationAttachment[] {
  const files = new Map<string, ConversationAttachment>()
  let bytes = 0
  const recent = turns.filter(turn => turn.state === 'completed').slice(-10).reverse()
  for (const file of [...current, ...recent.flatMap(turn => turn.attachmentRefs ?? [])]) {
    if (files.has(file.id) || bytes + file.size > 4 * maxConversationAttachmentBytes || files.size >= 12) continue
    files.set(file.id, file)
    bytes += file.size
  }
  return [...files.values()]
}

export function conversationResumePrompt(turns: readonly Turn[], prompt: string): string {
  const completed = turns.filter(turn => turn.state === 'completed')
  const budget = 32_000 - prompt.length - 160
  if (budget < 64 || !completed.length) return prompt
  const display = (turn: Turn) => {
    const known = new Set(turn.attachmentRefs?.map(file => file.name))
    const names = turn.attachments.map(name => known.has(name) ? name : name + '（只有文件名，可能需要用户重新提供原件）')
    return `用户：${turn.prompt}${names.length ? '\n附件：' + names.join('、') : ''}\n回复：${turn.reply}`
  }
  const recent = completed.slice(-10)
  const first = recent[0] === completed[0] ? '' : `最初的需求：${completed[0].prompt.slice(0, Math.min(1200, Math.floor(budget / 4)))}\n\n`
  const history = recent.map(display).join('\n\n').slice(-(budget - first.length)).replace(/^[\uDC00-\uDFFF]/, '')
  return `以下对话历史作为续聊背景。根据用户当前的消息继续处理未完成的事项。\n\n${first}${history}\n\n当前消息：\n${prompt}`
}
