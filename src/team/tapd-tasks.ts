import { defaultTaskType, emptyProject, enabledTaskTypes, isTriageEnabled, taskStatusGroup, taskStatusesForType } from '../shared/project.js'
import type { ProjectTask, ProjectView, TaskInput, TaskStatusGroup } from '../shared/project.js'
import { isTapdWorkId, parseTapdItemId, tapdPriority, tapdReference, tapdStatusGroup } from '../shared/tapd.js'
import type { TapdKind } from '../shared/tapd.js'
import { applyProject, createTask, projectConfig } from './project.js'
import type { ProjectScope } from './project.js'
import type { TapdRemoteItem } from './tapd-api.js'

type TaskState = { project?: ProjectView }

export type TapdField = 'title' | 'description' | 'status'
export interface TapdMirror { taskId: string; signature: string; modifiedAt: number }
export type TapdMirrors = Record<string, TapdMirror>
export const tapdCreationMarker = (id: string) => 'CrewMesh 同步编号 TAPD-' + id
export const tapdCreationToken = (description: string) => /CrewMesh 同步编号 TAPD-([a-f0-9-]{36})\b/i.exec(description)?.[1]

function safeText(value: string, maximum: number) { return value.replaceAll('\0', '').trim().slice(0, maximum).trimEnd() }

export function tapdDescription(value: string) {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  const text = value.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div|li|h[1-6]|tr|blockquote)\s*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, key: string) => {
      if (key[0] !== '#') return entities[key.toLowerCase()] ?? match
      const value = key[1]?.toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10)
      return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : match
    }).replace(/\r\n?/g, '\n')
  return text.replace(/(?:^|\n)CrewMesh 同步编号 TAPD-[0-9a-f-]{36}(?=\s*$)/i, '').replace(/\n{3,}/g, '\n\n')
}

export function tapdOutboundHtml(text: string, marker?: string) {
  const escaped = text.replaceAll('\0', '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;').replace(/\r\n?|\n/g, '<br>')
  return marker ? escaped + (escaped ? '<br><br>' : '') + marker : escaped
}

export function mappedTapdGroup(status: string, labels: Record<string, string>) {
  return (Object.hasOwn(labels, status) ? tapdStatusGroup(labels[status]) : undefined) ?? tapdStatusGroup(status)
}

export function mappedTapdStatus(group: TaskStatusGroup, labels: Record<string, string>, current?: string) {
  if (current && mappedTapdGroup(current, labels) === group) return current
  return Object.keys(labels).find(status => mappedTapdGroup(status, labels) === group)
}

export function tapdTaskKind(task: ProjectTask, projectId: string): TapdKind | undefined {
  if (task.external) {
    const linked = task.external.provider === 'tapd' && parseTapdItemId(task.external.id)
    return linked && linked.projectId === projectId ? linked.kind : undefined
  }
  if (task.typeId === 'feature' || task.typeId === 'story') return 'story'
  if (task.typeId === 'bug') return 'bug'
}

export function tapdRemoteSignature(item: TapdRemoteItem) {
  return JSON.stringify([item.title, item.description, item.status, item.priority ?? '', item.startDate ?? '', item.dueDate ?? ''])
}

export function tapdMirroredTask(state: TaskState, spaceId: string, reference: string, mirrors?: TapdMirrors) {
  const id = mirrors?.[reference]?.taskId
  return state.project?.tasks.find(task => id ? task.id === id :
    task.spaceId === spaceId && task.external?.provider === 'tapd' && task.external.id === reference)
}

function calendar(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return
  const date = new Date(value + 'T00:00:00Z')
  if (Number.isFinite(+date) && date.toISOString().startsWith(value)) return value
}

export function applyTapdItem(state: TaskState, spaceId: string, scope: ProjectScope, item: TapdRemoteItem,
  labels: Record<string, string>, mirrors?: TapdMirrors, protectedFields: readonly TapdField[] = [], options: { intake?: boolean } = {}): 'imported' | 'updated' | 'skipped' {
  if (item.secret || !isTapdWorkId(item.id)) return 'skipped'
  const external = tapdReference(item.projectId, item.kind, item.id)
  const mirror = mirrors?.[external.id]
  const existing = tapdMirroredTask(state, spaceId, external.id, mirrors)
  if (existing && (existing.spaceId !== spaceId || existing.archived || existing.deletedAt !== undefined) ||
    mirror && (!existing || mirror.modifiedAt > item.modifiedAt)) return 'skipped'
  const signature = tapdRemoteSignature(item)
  if (mirror?.signature === signature && mirror.modifiedAt === item.modifiedAt) return 'skipped'
  // A standalone import can run alongside a synchronization rule or a file import.
  // Leave an existing copy to its owner or to the ongoing rule.
  if (existing && !mirrors) return 'skipped'

  const project = state.project ??= emptyProject()
  const config = projectConfig(project, spaceId)
  const preferred = item.kind === 'story' ? 'feature' : 'bug'
  const type = existing?.typeId ?? enabledTaskTypes(config).find(value =>
    value.id === preferred && taskStatusesForType(config, preferred).length)?.id ?? defaultTaskType(config)?.id
  if (!type) throw new Error('目标空间没有可用的任务类型。')
  const group = mappedTapdGroup(item.status, labels)
  const triage = !existing && options.intake && isTriageEnabled(project, spaceId) ? taskStatusesForType(config, type).find(value => value.group === 'triage')?.id : undefined
  const status = triage ?? (group && (!existing || taskStatusGroup(existing, config) !== group)
    ? taskStatusesForType(config, type).find(value => value.group === group)?.id : undefined)
  let priority = item.priority && tapdPriority(item.priority, item.kind) || undefined
  if (priority === 'lowest' && scope.priorityLevels !== 5) priority = 'low'
  let startDate = calendar(item.startDate), dueDate = calendar(item.dueDate)
  if (startDate && dueDate && startDate > dueDate) { startDate = undefined; dueDate = undefined }
  if (existing) {
    if (startDate && !dueDate && existing.dueDate && startDate > existing.dueDate) startDate = undefined
    if (dueDate && !startDate && existing.startDate && dueDate < existing.startDate) dueDate = undefined
  }
  const title = safeText(item.title, 200) || 'TAPD #' + item.id
  const description = safeText(tapdDescription(item.description), 24_000)
  const author = 'author' in item && typeof item.author === 'string' ? safeText(item.author, 100) : ''
  const actor = { ...scope, actorId: 'tapd:' + item.projectId + (author ? ':' + encodeURIComponent(author) : ''), actorName: author || 'TAPD' }
  if (!existing) {
    const created = createTask(project, actor, spaceId, { title, description, typeId: type, status, startDate, dueDate, priority }, external)
    if (mirrors) mirrors[external.id] = { taskId: created.id, signature, modifiedAt: item.modifiedAt }
    return 'imported'
  }
  // Signature contains the last observed remote values, not a snapshot of local fields.
  // A file-bound task has no baseline; associate it without replacing its local edits.
  let previous: string[] | undefined
  try {
    const value: unknown = mirror && JSON.parse(mirror.signature)
    if (Array.isArray(value) && value.length === 6 && value.every(entry => typeof entry === 'string')) previous = value
  } catch { /* Treat a missing or invalid baseline as a first association. */ }
  const current = JSON.parse(signature) as string[]
  const remoteChanged = (index: number) => !!previous && previous[index] !== current[index]
  const patch: TaskInput = { title: existing.title, description: existing.description }
  const fields = new Set<string>()
  if (remoteChanged(0) && existing.title !== title && !protectedFields.includes('title')) { patch.title = title; fields.add('title') }
  if (remoteChanged(1) && existing.description !== description && !protectedFields.includes('description')) { patch.description = description; fields.add('description') }
  if (remoteChanged(2) && status && !protectedFields.includes('status')) { patch.status = status; fields.add('status') }
  if (remoteChanged(3) && priority && existing.priority !== priority) { patch.priority = priority; fields.add('priority') }
  if (remoteChanged(4) && (!item.startDate || startDate) && (startDate ?? null) !== (existing.startDate ?? null)) { patch.startDate = startDate ?? null; fields.add('startDate') }
  if (remoteChanged(5) && (!item.dueDate || dueDate) && (dueDate ?? null) !== (existing.dueDate ?? null)) { patch.dueDate = dueDate ?? null; fields.add('dueDate') }
  const changed = fields.size > 0
  if (changed) applyProject(project, actor, { type: 'task.update', id: existing.id, patch })
  mirrors![external.id] = { taskId: existing.id, signature, modifiedAt: item.modifiedAt }
  return changed ? 'updated' : 'skipped'
}
