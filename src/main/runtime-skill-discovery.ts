import { homedir } from 'node:os'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { readCodexSkillPackage } from './codex-skill-import'
import type { AgentSkill, SkillSourceRuntime } from '../shared/assistant'

/** Discover portable skill packages without starting or authenticating a runtime. */
export async function discoverLocalSkills(source: SkillSourceRuntime, cwd: string, home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<AgentSkill[]> {
  const globals: Record<SkillSourceRuntime, string[]> = {
    codex: ['.codex/skills', '.agents/skills'],
    copilot: ['.copilot/skills', '.agents/skills'],
    pi: ['.pi/agent/skills', '.agents/skills'],
    antigravity: ['.gemini/config/skills', '.gemini/antigravity-cli/skills', '.gemini/skills', '.gemini/antigravity/skills', '.agents/skills'],
  }
  const projects: Record<SkillSourceRuntime, string[]> = {
    codex: ['.agents/skills', '.codex/skills'],
    copilot: ['.github/skills', '.claude/skills', '.agents/skills'],
    pi: ['.pi/skills', '.agents/skills'],
    antigravity: ['.agents/skills', '.agent/skills'],
  }
  const roots = globals[source].map(path => join(home, path))
  const dataHome = source === 'codex' ? env.CODEX_HOME : source === 'copilot' ? env.COPILOT_HOME
    : source === 'pi' ? env.PI_CODING_AGENT_DIR || env.OAR_PI_AGENT_DIR : undefined
  if (dataHome && isAbsolute(dataHome)) roots.unshift(join(dataHome, 'skills'))
  let folder = resolve(cwd)
  const ancestors = [folder]
  while (true) {
    if (await lstat(join(folder, '.git')).catch(() => null)) {
      for (const ancestor of ancestors.slice(1)) roots.push(...projects[source].map(path => join(ancestor, path)))
      break
    }
    const parent = dirname(folder)
    if (parent === folder) break
    folder = parent
    ancestors.push(folder)
  }
  roots.push(...projects[source].map(path => join(ancestors[0], path)))
  const found = new Map<string, AgentSkill>()
  let visited = 0
  async function walk(directory: string, depth: number): Promise<void> {
    if (depth > 8 || visited++ > 10000) return
    const info = await lstat(directory).catch(() => null)
    if (!info?.isDirectory() || info.isSymbolicLink()) return
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
    const skillFile = entries.find(entry => (process.platform === 'win32' ? entry.name.toUpperCase() : entry.name) === (process.platform === 'win32' ? 'SKILL.MD' : 'SKILL.md') && entry.isFile())
    if (skillFile) {
      const path = join(directory, skillFile.name)
      try {
        const input = await readCodexSkillPackage(path, undefined, { metadataOnly: true })
        found.set(path, { name: input.name, description: input.description, path, source: 'runtime' })
      } catch { /* Invalid packages remain unavailable for import. */ }
      return
    }
    for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink()) await walk(join(directory, entry.name), depth + 1)
  }
  for (const root of new Set(roots)) {
    const info = await lstat(root).catch(() => null)
    const canonical = info?.isDirectory() && !info.isSymbolicLink() && await realpath(root).catch(() => null)
    if (canonical) await walk(canonical, 0)
  }
  return [...found.values()].sort((first, second) => first.name.localeCompare(second.name) || first.path.localeCompare(second.path))
}
