import { maxTaskAttachmentBytes, maxTaskAttachments } from './project.js'
import type { TaskAttachment } from './project.js'

export interface CrewWorkspaceFile extends TaskAttachment {
  source: 'task' | 'artifact'
}

export interface CrewArtifactInput {
  name: string
  content: string
}

export const machineCrewFileReadPath = '/api/machines/runs/crew-file'
export const crewArtifactMaxBytes = 16 * 1024
export const crewWorkspaceArtifactBytes = 64 * 1024
export const crewWorkspaceMaxArtifacts = 16
export const crewWorkspaceMaxFiles = maxTaskAttachments + crewWorkspaceMaxArtifacts
export const crewWorkspaceFileResponseBytes = Math.ceil(maxTaskAttachmentBytes / 3) * 4 + 1024

export function validCrewWorkspaceFile(value: unknown): value is CrewWorkspaceFile {
  if (!value || typeof value !== 'object') return false
  const file = value as Partial<CrewWorkspaceFile>
  return typeof file.id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(file.id) &&
    typeof file.name === 'string' && file.name.trim() === file.name && file.name.length > 0 && file.name.length <= 255 &&
    file.name !== '.' && file.name !== '..' && !/[\x00-\x1f\x7f/\\]/.test(file.name) &&
    typeof file.size === 'number' && Number.isSafeInteger(file.size) && file.size > 0 && file.size <= maxTaskAttachmentBytes &&
    (file.source === 'task' || file.source === 'artifact' && file.size <= crewArtifactMaxBytes)
}

export function readCrewArtifactInputs(value: unknown): CrewArtifactInput[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 4) throw new Error('一次最多生成 4 个小队文件。')
  const encoder = new TextEncoder()
  return value.map(item => {
    const name = item?.name, content = item?.content
    if (typeof name !== 'string' || name.length > 128 || !name.trim() || name.trim().endsWith('.') || /[\x00-\x1f\x7f/\\:*?"<>|]/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name.trim()) ||
      typeof content !== 'string' || !content.length || content.includes('\0') || encoder.encode(content).length > crewArtifactMaxBytes) {
      throw new Error('小队文件需要有效的文件名与不超过 16 KiB 的文本。')
    }
    return { name: name.trim(), content }
  })
}
