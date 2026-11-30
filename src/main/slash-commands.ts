import { readFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { AgentSkill, RuntimeId, SkillSourceRuntime } from '../shared/assistant'
import type { AcpAvailableCommand, McpServer } from '../shared/codex-acp'
import { maxSkillBytes, parseSkillMarkdown } from '../shared/ecosystem'
import { dedupeSlashCommands } from '../shared/slash-commands'
import type { SlashCommandArgument, SlashCommandItem } from '../shared/slash-commands'
import { isAgentSkillFile } from '../runtime/agent-skill-instructions'
import { McpPromptRegistry } from './mcp-prompts'
import { discoverLocalSkills } from './runtime-skill-discovery'

export interface SharedSkillCommandSeed {
  id: string
  spaceId: string
  name: string
  description: string
}

export interface CollectSlashCommandsInput {
  runtimeId: RuntimeId
  runtimeLabel: string
  cwd?: string
  isRemote?: boolean
  hasConversation?: boolean
  language?: 'zh-CN' | 'en'
  boundLocalSkills?: readonly AgentSkill[]
  sharedSkills?: readonly SharedSkillCommandSeed[]
  acpCommands?: readonly AcpAvailableCommand[]
  mcpServers?: readonly McpServer[]
  mcpPromptRegistry?: McpPromptRegistry
  forceMcpRefresh?: boolean
  mcpTimeoutMs?: number
  mcpTransport?: typeof fetch
  discoverSkills?: (source: SkillSourceRuntime, cwd: string) => Promise<AgentSkill[]>
}

function formatMcpArgumentHint(args: readonly SlashCommandArgument[]): string | undefined {
  if (!args.length) return undefined
  return args.map(arg => (arg.required ? `<${arg.name}>` : `[${arg.name}]`)).join(' ')
}

function normalizeSkillCommandName(raw: string): string {
  const cleaned = raw.trim().replace(/^\/+/, '').replace(/\s+/g, '-')
  return cleaned.slice(0, 64)
}

async function readSkillSlashMetadata(skill: AgentSkill): Promise<{
  name: string
  description: string
  argumentHint?: string
  userInvocable: boolean
} | null> {
  if (!await isAgentSkillFile(skill.path)) return null
  try {
    const content = await readFile(skill.path, 'utf8')
    if (Buffer.byteLength(content, 'utf8') > maxSkillBytes || !content.trim()) return null
    const parsed = parseSkillMarkdown(content)
    if (parsed.userInvocable === false) return null
    const name = normalizeSkillCommandName(parsed.name || skill.name || basename(dirname(skill.path)))
    if (!name) return null
    const description = (parsed.description || skill.description || '').trim()
    return {
      name,
      description,
      argumentHint: parsed.argumentHint,
      userInvocable: true,
    }
  } catch {
    return null
  }
}

export function getHarnessSlashCommands({
  runtimeId,
  runtimeLabel,
  isRemote = false,
  language = 'zh-CN',
  acpCommands = [],
}: {
  runtimeId: RuntimeId
  runtimeLabel: string
  isRemote?: boolean
  language?: 'zh-CN' | 'en'
  acpCommands?: readonly AcpAvailableCommand[]
}): SlashCommandItem[] {
  const tr = (zh: string, en: string) => (language === 'en' ? en : zh)
  const items: SlashCommandItem[] = []

  // First include dynamic commands advertised via ACP `available_commands_update` (future-proof for Antigravity & custom ACP runtimes).
  const acpIgnored = new Set(['clear', 'new', 'compact', 'model', 'settings', 'quit', 'exit', 'help', 'hotkeys', 'login', 'logout'])
  for (const command of acpCommands) {
    const name = command.name.trim().replace(/^\/+/, '')
    if (!name || acpIgnored.has(name.toLowerCase())) continue
    items.push({
      id: `harness:${runtimeId}:acp:${name.toLowerCase()}`,
      name,
      description: command.description || tr(`${runtimeLabel} 原生指令`, `${runtimeLabel} native command`),
      ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
      origin: 'harness',
      originLabel: runtimeLabel,
      group: 'session',
      mode: command.argumentHint ? 'chip' : 'action',
      icon: 'harness',
      keywords: [runtimeLabel, name],
      execution: { kind: 'harness-native', runtimeId, command: name, mode: 'passthrough' },
    })
  }

  if (isRemote) return items

  if (runtimeId === 'codex') {
    items.push(
      {
        id: 'harness:codex:plan',
        name: 'plan',
        description: tr('切换到只读规划模式，先制定实现方案再执行', 'Switch to read-only plan mode before making changes'),
        argumentHint: tr('[需要规划的任务]', '[what to plan]'),
        origin: 'harness',
        originLabel: runtimeLabel,
        group: 'session',
        mode: 'chip',
        icon: 'harness',
        keywords: ['计划', '规划', '方案', 'plan'],
        execution: { kind: 'harness-native', runtimeId: 'codex', command: 'plan', mode: 'rpc' },
      },
      {
        id: 'harness:codex:review',
        name: 'review',
        description: tr('审查当前工作区的代码变更并定位问题', 'Review current workspace changes for bugs and regressions'),
        argumentHint: tr('[审查重点或范围]', '[scope or focus]'),
        origin: 'harness',
        originLabel: runtimeLabel,
        group: 'session',
        mode: 'chip',
        icon: 'harness',
        keywords: ['代码审查', '评审', 'diff', 'review'],
        execution: { kind: 'harness-native', runtimeId: 'codex', command: 'review', mode: 'rpc' },
      },
      {
        id: 'harness:codex:init',
        name: 'init',
        description: tr('为当前仓库生成或完善 AGENTS.md 项目指南', 'Generate or update repository AGENTS.md guidance'),
        argumentHint: tr('[补充要求]', '[notes]'),
        origin: 'harness',
        originLabel: runtimeLabel,
        group: 'session',
        mode: 'chip',
        icon: 'harness',
        keywords: ['初始化', '项目说明', 'agents.md'],
        execution: { kind: 'harness-native', runtimeId: 'codex', command: 'init', mode: 'rpc' },
      },
    )
  } else if (runtimeId === 'copilot') {
    items.push(
      {
        id: 'harness:copilot:plan',
        name: 'plan',
        description: tr('先输出分步实现方案再动手修改', 'Draft a step-by-step plan before modifying files'),
        argumentHint: tr('[需要规划的任务]', '[what to plan]'),
        origin: 'harness',
        originLabel: runtimeLabel,
        group: 'session',
        mode: 'chip',
        icon: 'harness',
        keywords: ['计划', '规划', '方案', 'plan'],
        execution: { kind: 'harness-native', runtimeId: 'copilot', command: 'plan', mode: 'rpc' },
      },
      {
        id: 'harness:copilot:review',
        name: 'review',
        description: tr('审查当前目录的代码改动并给出建议', 'Review current directory changes'),
        argumentHint: tr('[审查重点]', '[focus]'),
        origin: 'harness',
        originLabel: runtimeLabel,
        group: 'session',
        mode: 'chip',
        icon: 'harness',
        keywords: ['代码审查', '评审', 'review'],
        execution: { kind: 'harness-native', runtimeId: 'copilot', command: 'review', mode: 'rpc' },
      },
      {
        id: 'harness:copilot:delegate',
        name: 'delegate',
        description: tr('委派 GitHub Copilot 云端 Agent 处理任务或创建 PR', 'Delegate a task to Copilot cloud coding agent'),
        argumentHint: tr('<任务描述>', '<task description>'),
        origin: 'harness',
        originLabel: runtimeLabel,
        group: 'session',
        mode: 'chip',
        icon: 'harness',
        keywords: ['委派', '云端', 'pr', 'delegate'],
        execution: { kind: 'harness-native', runtimeId: 'copilot', command: 'delegate', mode: 'passthrough' },
      },
    )
  } else if (runtimeId === 'pi') {
    items.push({
      id: 'harness:pi:plan',
      name: 'plan',
      description: tr('以结构化方式梳理方案与实施步骤', 'Draft a structured implementation plan'),
      argumentHint: tr('[需要规划的主题]', '[what to plan]'),
      origin: 'harness',
      originLabel: runtimeLabel,
      group: 'session',
      mode: 'chip',
      icon: 'harness',
      keywords: ['计划', '规划', '方案', 'plan'],
      execution: { kind: 'harness-native', runtimeId: 'pi', command: 'plan', mode: 'rpc' },
    })
  }

  return items
}

export async function collectSlashCommands(input: CollectSlashCommandsInput): Promise<SlashCommandItem[]> {
  const tr = (zh: string, en: string) => (input.language === 'en' ? en : zh)
  const items: SlashCommandItem[] = []

  // 1. Harness commands (ACP dynamic + runtime capability adapter)
  items.push(...getHarnessSlashCommands({
    runtimeId: input.runtimeId,
    runtimeLabel: input.runtimeLabel,
    isRemote: input.isRemote,
    language: input.language,
    acpCommands: input.acpCommands,
  }))

  // 2. Skill commands bound to this Agent / discovered in the current workspace & runtime
  const seenPaths = new Set<string>()
  const boundLocal = input.boundLocalSkills ?? []
  const discoveredLocal = !input.isRemote && input.cwd
    ? await (input.discoverSkills ?? discoverLocalSkills)(input.runtimeId, input.cwd).catch(() => [])
    : []

  const addLocalSkills = async (skills: readonly AgentSkill[], badge: string) => {
    const resolved = await Promise.all(skills.map(async skill => {
      if (seenPaths.has(skill.path)) return null
      seenPaths.add(skill.path)
      const meta = await readSkillSlashMetadata(skill)
      if (!meta) return null
      return { skill, meta }
    }))
    for (const entry of resolved) {
      if (!entry) continue
      const { skill, meta } = entry
      items.push({
        id: `skill:local:${skill.path}`,
        name: meta.name,
        description: meta.description || tr(`调用技能「${meta.name}」`, `Invoke skill “${meta.name}”`),
        ...(meta.argumentHint ? { argumentHint: meta.argumentHint } : {}),
        origin: 'skill',
        originLabel: badge,
        group: 'skill',
        mode: 'chip',
        icon: 'skill',
        keywords: ['skill', '技能', meta.name, skill.name],
        execution: { kind: 'skill', skillName: meta.name, path: skill.path, source: skill.source ?? 'local' },
      })
    }
  }

  await addLocalSkills(boundLocal, tr('Skill · Agent', 'Skill · Agent'))

  for (const shared of input.sharedSkills ?? []) {
    const name = normalizeSkillCommandName(shared.name)
    if (!name) continue
    items.push({
      id: `skill:shared:${shared.spaceId}:${shared.id}`,
      name,
      description: shared.description.trim() || tr(`调用空间共享技能「${shared.name}」`, `Invoke shared skill “${shared.name}”`),
      origin: 'skill',
      originLabel: tr('Skill · 共享', 'Skill · Shared'),
      group: 'skill',
      mode: 'chip',
      icon: 'skill',
      keywords: ['skill', '技能', '共享', shared.name],
      execution: { kind: 'skill', skillName: name, source: `shared:${shared.spaceId}:${shared.id}` },
    })
  }

  await addLocalSkills(discoveredLocal, tr('Skill · 本机', 'Skill · Local'))

  // 3. MCP Prompt commands from the current session's authorized MCP servers
  if (!input.isRemote && input.mcpServers?.length) {
    const registry = input.mcpPromptRegistry ?? new McpPromptRegistry()
    const mcpPrompts = await registry.discover(input.mcpServers, {
      cwd: input.cwd,
      force: input.forceMcpRefresh,
      timeoutMs: input.mcpTimeoutMs,
      transport: input.mcpTransport,
    }).catch(() => [])

    for (const prompt of mcpPrompts) {
      const commandName = `mcp:${prompt.server}:${prompt.name}`
      const hint = formatMcpArgumentHint(prompt.arguments)
      items.push({
        id: `mcp:${prompt.server}:${prompt.name}`,
        name: commandName,
        aliases: [prompt.name, `${prompt.server}:${prompt.name}`],
        description: prompt.description || tr(`调用 ${prompt.server} 的 MCP 指令 ${prompt.name}`, `Invoke MCP prompt ${prompt.name} from ${prompt.server}`),
        ...(hint ? { argumentHint: hint } : {}),
        origin: 'mcp',
        originLabel: `MCP · ${prompt.server}`,
        group: 'mcp',
        mode: 'chip',
        icon: 'mcp',
        keywords: ['mcp', prompt.server, prompt.name, ...(prompt.title ? [prompt.title] : [])],
        execution: {
          kind: 'mcp-prompt',
          server: prompt.server,
          prompt: prompt.name,
          ...(prompt.arguments.length ? { arguments: prompt.arguments } : {}),
        },
      })
    }
  }

  return dedupeSlashCommands(items)
}

export function buildHarnessSlashDirective(command: string, args: string): {
  collaborationMode?: 'plan'
  directive?: string
  displayPrompt: string
} {
  const detail = args.trim()
  const displayPrompt = detail ? `/${command} ${detail}` : `/${command}`
  switch (command.toLowerCase()) {
    case 'plan':
      return {
        collaborationMode: 'plan',
        directive: detail
          ? `用户通过 /plan 请求先制定清晰的实现方案（只读分析，不要修改文件），再等待确认执行：\n\n${detail}`
          : '用户通过 /plan 请求先对当前上下文制定清晰的实现方案（只读分析，不要修改文件），再等待确认执行。',
        displayPrompt,
      }
    case 'review':
      return {
        directive: detail
          ? `用户通过 /review 请求代码审查。请检查当前工作区改动、识别潜在缺陷、边界问题与回归风险，并按严重程度给出可定位的建议。重点范围：${detail}`
          : '用户通过 /review 请求代码审查。请检查当前工作区改动、识别潜在缺陷、边界问题与回归风险，并按严重程度给出可定位的建议。',
        displayPrompt,
      }
    case 'init':
      return {
        directive: detail
          ? `用户通过 /init 请求为当前项目生成或完善 AGENTS.md 项目指南，总结架构、常用构建测试命令与开发约定。补充要求：${detail}`
          : '用户通过 /init 请求为当前项目生成或完善 AGENTS.md 项目指南，总结架构、常用构建测试命令与开发约定。',
        displayPrompt,
      }
    default:
      return { displayPrompt }
  }
}
