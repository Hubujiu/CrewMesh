import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import type { McpServer } from '../shared/codex-acp'
import type { AgentProfile, AgentSkill } from '../shared/assistant'
import { findConnector, maxSkillBytes } from '../shared/ecosystem'
import { connectorCredential } from './ecosystem'
import { notionReadOnlyBridge } from './notion-bridge'
import type { StoredAgent } from './history'

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function parseAgentMcp(config: string): McpServer[] {
  if (!config.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(config)
  } catch {
    throw new Error('MCP 配置须为有效的 JSON。')
  }
  const root = asObject(parsed)
  const servers = root && asObject(root.mcpServers)
  if (!servers || Object.keys(root).length !== 1 || Object.keys(servers).length > 16) {
    throw new Error('请在 mcpServers 对象中配置最多 16 个 MCP 服务。')
  }
  return Object.entries(servers).map(([name, value]) => {
    const server = asObject(value)
    if (!/^[\w:@/.-]{1,80}$/.test(name) || Object.hasOwn(Object.prototype, name) || !server) {
      throw new Error('MCP 服务名称或配置无效。')
    }
    const { type, url, command, args, env, headers } = server
    const allowed = url === undefined ? ['type', 'command', 'args', 'env'] : ['type', 'url', 'headers']
    if (Object.keys(server).some(key => !allowed.includes(key))) {
      throw new Error(`MCP 服务「${name}」含有不支持的字段。`)
    }
    function strings(value: unknown, field: string) {
      if (value === undefined) return undefined
      const entries = asObject(value)
      if (!entries || Object.values(entries).some(item => typeof item !== 'string' || item.includes('\0'))) {
        throw new Error(`MCP 服务「${name}」的 ${field} 应为字符串键值对。`)
      }
      return entries as Record<string, string>
    }
    if (url !== undefined) {
      const endpoint = typeof url === 'string' ? URL.parse(url) : null
      if ((type !== undefined && type !== 'http') || !endpoint ||
        !['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
        throw new Error(`MCP 服务「${name}」需要有效的 HTTP 或 HTTPS 地址。`)
      }
      return { name, type: 'http', url: endpoint.href, headers: strings(headers, 'headers') }
    }
    if ((type !== undefined && type !== 'stdio') || typeof command !== 'string' || !command.trim() || command.includes('\0') ||
      (args !== undefined && (!Array.isArray(args) || args.some(arg => typeof arg !== 'string' || arg.includes('\0'))))) {
      throw new Error(`MCP 服务「${name}」需要 command，args 应为字符串数组。`)
    }
    return { name, command: command.trim(), args, env: strings(env, 'env') }
  })
}

export function publicAgent({ mcpConfig, localVariantSkills: _localVariantSkills, variantOverrides: _variantOverrides, localRuntime: _localRuntime, templateCreationId: _templateCreationId, grokTemplateBaseline: _grokTemplateBaseline, ...agent }: StoredAgent): AgentProfile {
  return { ...agent, mcpConnections: parseAgentMcp(mcpConfig).map(server => ({
    name: server.name, transport: 'url' in server ? 'http' : 'stdio',
  })) }
}

export function keepAgentMcp(config: string, names: string[]): string {
  const servers = parseAgentMcp(config)
  if (new Set(names).size !== names.length || names.some(name => !servers.some(server => server.name === name))) {
    throw new Error('所选 MCP 连接无效。')
  }
  if (!names.length) return ''
  if (names.length === servers.length) return config
  return JSON.stringify({ mcpServers: Object.fromEntries(
    servers.filter(server => names.includes(server.name)).map(({ name, ...settings }) => [name, settings]),
  ) })
}

export function setCatalogMcp(config: string, id: string, enabled: boolean, tokenVariable: string): string {
  const connector = findConnector(id)
  if (!connector || typeof enabled !== 'boolean') throw new Error('所选连接器不可用。')
  const servers = parseAgentMcp(config).filter(server => server.name !== connector.id)
  if (enabled) {
    if (servers.length >= 16) throw new Error('一个 Agent 最多支持 16 个连接。')
    if (connector.id === 'crewmesh-notion') servers.push({
      name: connector.id, command: 'crewmesh-notion-readonly', args: [],
      env: { ELECTRON_RUN_AS_NODE: '1', CREWMESH_NOTION_BRIDGE_TOKEN: '${' + tokenVariable + '}' },
    })
    else servers.push({ name: connector.id, type: 'http', url: connector.endpoint,
      headers: { Authorization: 'Bearer ${' + tokenVariable + '}' } })
  }
  return servers.length ? JSON.stringify({
    mcpServers: Object.fromEntries(servers.map(({ name, ...settings }) => [name, settings])),
  }) : ''
}

export function resolveAgentMcp(servers: McpServer[]): McpServer[] {
  return servers.map(server => {
    function resolve(values?: Readonly<Record<string, string>>) {
      return values && Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.replace(
        /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g,
        (_match, name: string) => {
          const resolved = connectorCredential(name) ?? process.env[name]
          if (resolved === undefined) throw new Error(`MCP 服务「${server.name}」缺少环境变量 ${name}。`)
          return resolved
        },
      )]))
    }
    if (!('url' in server) && server.name === 'crewmesh-notion' && server.command === 'crewmesh-notion-readonly') {
      return { ...server, command: process.execPath, args: ['-e', notionReadOnlyBridge], env: resolve(server.env) }
    }
    return 'url' in server ? { ...server, headers: resolve(server.headers) } : { ...server, env: resolve(server.env) }
  })
}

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

export async function prepareAgent(agent: StoredAgent) {
  const instructions = await prepareSkillInstructions(agent.skills)
  return {
    agent: { id: agent.id, name: agent.name, avatar: agent.avatar },
    agentInstructions: [agent.instructions, ...instructions].filter(Boolean).join('\n\n') || undefined,
    agentMcp: parseAgentMcp(agent.mcpConfig),
  }
}
