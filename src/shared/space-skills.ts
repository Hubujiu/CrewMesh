import type { SkillSupportFile } from './ecosystem.js'

export const sharedSkillUploadPath = '/api/space-skills/upload'
export const maxSharedSkillUploadBytes = 6 * 1024 * 1024
export const machineSkillClaimPath = '/api/machines/runs/claim-with-skill-packages'
export const machineSkillReadPath = '/api/machines/runs/skill-package'

export interface SharedSpaceSkill {
  id: string
  spaceId: string
  name: string
  description: string
  addedById: string
  updatedAt: number
  revision: number
  canManage: boolean
  fileCount?: number
}

export interface SharedSpaceSkillDetail extends SharedSpaceSkill {
  body: string
  supportFiles?: SkillSupportFile[]
}

export interface SharedSpaceSkillDraft {
  name: string
  description: string
  body: string
}

export interface SharedSkillBinding {
  skillIds: string[]
  revision: number
}

export type SharedRunSkill = Pick<SharedSpaceSkillDetail, 'id' | 'name' | 'description' | 'revision' | 'body' | 'fileCount'>

export type SharedSpaceSkillCommand =
  | { type: 'spaceSkill.read'; spaceId: string; id: string }
  | { type: 'spaceSkill.create'; spaceId: string; input: SharedSpaceSkillDraft }
  | { type: 'spaceSkill.upload'; spaceId: string; requestId: string; ifActorId: string; ifOrganizationId: string; input: SharedSpaceSkillDraft & { supportFiles?: SkillSupportFile[] } }
  | { type: 'spaceSkill.update'; spaceId: string; id: string; ifRevision: number; input: SharedSpaceSkillDraft }
  | { type: 'spaceSkill.delete'; spaceId: string; id: string; ifRevision: number }
  | { type: 'agent.sharedSkills'; id: string; skillIds: string[]; ifRevision: number }

export function sharedSkillRunKey(skills: readonly Pick<SharedRunSkill, 'id' | 'revision'>[]): string | undefined {
  return skills.length ? JSON.stringify(skills.map(skill => [skill.id, skill.revision])) : undefined
}

export function sharedSkillInstructions(skill: SharedRunSkill): string {
  return [`空间共享技能「${skill.name}」`, skill.description, '', skill.body].join('\n')
}
