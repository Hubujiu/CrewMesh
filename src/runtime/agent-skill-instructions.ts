import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import type { AgentSkill } from '../shared/assistant.js'
import { maxSkillBytes } from '../shared/ecosystem.js'

export async function isAgentSkillFile(path: string): Promise<boolean> {
  if (!isAbsolute(path) || basename(path).toUpperCase() !== 'SKILL.MD') return false
  const info = await stat(path).catch(() => null)
  return !!info?.isFile() && info.size > 0 && info.size <= maxSkillBytes
}

export async function readAgentSkill(path: string): Promise<{ skill: AgentSkill; content: string }> {
  const name = basename(dirname(path))
  if (!await isAgentSkillFile(path)) {
    throw new Error(`请选择有效的 SKILL.md 文件，每个技能最大 16 KB。\n${path}`)
  }
  const content = await readFile(path, 'utf8')
  if (Buffer.byteLength(content, 'utf8') > maxSkillBytes || !content.trim()) {
    throw new Error(`技能「${name}」为空或超过 16 KB。`)
  }
  return { skill: { name, path }, content }
}

export async function prepareSkillInstructions(skills: AgentSkill[]): Promise<string[]> {
  const entries = await Promise.all(skills.map(async skill => ({ skill, content: (await readAgentSkill(skill.path)).content })))
  return entries.map(({ skill, content }) => [
    `技能「${skill.name}」`, `技能文件：${skill.path}`, content,
  ].join('\n'))
}
