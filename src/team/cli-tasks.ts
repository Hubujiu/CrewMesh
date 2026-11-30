import { createHash } from 'node:crypto'
import type { CliTaskCreateInput, CliTaskCreateResult } from '../shared/cli-tasks.js'
import type { ProjectTask, ProjectView } from '../shared/project.js'
import { taskStatusesForType } from '../shared/project.js'
import { formatTaskDeepLink } from '../shared/task-deep-link.js'
import { applyProject, projectConfig } from './project.js'
import type { ProjectScope } from './project.js'

function text(value: unknown, maximum: number, label: string, required = false): string {
  if (typeof value !== 'string' || value.length > maximum || value.includes('\0') || required && !value.trim()) {
    throw new Error(`请检查${label}。`)
  }
  return value.trim()
}

export function cliTaskInput(input: unknown): CliTaskCreateInput {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['organizationId', 'spaceId', 'title', 'description', 'type', 'status', 'requestId'].includes(key))) {
    throw new Error('任务请求数据无效。')
  }
  const value = input as Record<string, unknown>
  const requestId = value.requestId === undefined ? undefined : text(value.requestId, 128, '请求编号', true)
  if (requestId && !/^[A-Za-z0-9._-]{1,128}$/.test(requestId)) throw new Error('请求编号格式无效。')
  return {
    organizationId: text(value.organizationId, 80, '组织', true), spaceId: text(value.spaceId, 80, '空间', true),
    title: text(value.title, 200, '任务标题', true), description: text(value.description ?? '', 24_000, '任务描述'),
    type: value.type === undefined ? undefined : text(value.type, 120, '任务类型', true),
    status: value.status === undefined ? undefined : text(value.status, 120, '任务状态', true), requestId,
  }
}

export function cliTaskFingerprint(input: CliTaskCreateInput): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}

function resolveOption(items: { id: string; name: string }[], value: string, label: string): string {
  const byId = items.find(item => item.id === value)
  if (byId) return byId.id
  const normalized = value.normalize('NFC').toLowerCase()
  const matches = items.filter(item => item.name.normalize('NFC').toLowerCase() === normalized)
  if (matches.length !== 1) throw new Error(matches.length ? `${label}名称不唯一，请使用 ID。` : `未找到指定的${label}。`)
  return matches[0].id
}

export function createCliTask(project: ProjectView, scope: ProjectScope, input: CliTaskCreateInput): ProjectTask {
  const config = projectConfig(project, input.spaceId)
  const typeId = input.type === undefined ? 'task' : resolveOption(config.types, input.type, '任务类型')
  const type = config.types.find(item => item.id === typeId)
  if (!type) throw new Error('当前空间没有可用的默认任务类型，请指定类型。')
  const statuses = taskStatusesForType(config, type.id)
  const status = input.status === undefined ? undefined : resolveOption(statuses, input.status, '任务状态')
  const result = applyProject(project, scope, { type: 'task.create', spaceId: input.spaceId, input: { title: input.title, description: input.description, typeId, status } })
  return project.tasks.find(task => task.id === result.id)!
}

export function cliTaskResult(task: ProjectTask, organizationId: string, replayed = false): CliTaskCreateResult {
  const { id, key, title, description, typeId, status, spaceId } = task
  return { task: { id, key, title, description, typeId, status, spaceId, link: formatTaskDeepLink({ taskId: id, organizationId }) }, ...(replayed ? { replayed } : {}) }
}
