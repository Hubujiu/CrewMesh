import type { GitAuthorSettings } from './assistant.js'

export function emptyGitAuthor(): GitAuthorSettings {
  return { name: '', email: '', coauthor: '' }
}

export type GitAuthorRule<Source extends string> = { source: Source | 'inherit' } | { source: 'custom'; value: string }

export interface GitAuthorPolicy {
  name?: GitAuthorRule<'machine' | 'actor-agent'>
  email?: GitAuthorRule<'machine'>
  coauthor?: GitAuthorRule<'off' | 'agent'>
}

export interface GitAuthorPolicies {
  organization?: GitAuthorPolicy
  spaces: Record<string, GitAuthorPolicy>
}

export const agentCoauthor = 'CrewMesh Agent <agents@crewmesh.invalid>'

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Git 作者设置无效。')
  return input as Record<string, unknown>
}

export function parseGitAuthorPolicy(input: unknown, space: boolean): GitAuthorPolicy {
  const policy = record(input)
  if (Object.keys(policy).some(key => !['name', 'email', 'coauthor'].includes(key))) throw new Error('Git 作者设置无效。')
  function rule<Source extends string>(input: unknown, sources: readonly Source[], valid: (value: string) => boolean): GitAuthorRule<Source> | undefined {
    if (input === undefined) return
    const entry = record(input)
    if (entry.source === 'custom' && Object.keys(entry).every(key => key === 'source' || key === 'value') && typeof entry.value === 'string' &&
      !/[\x00-\x1F\x7F]/.test(entry.value) && valid(entry.value.trim())) return { source: 'custom', value: entry.value.trim() }
    if (Object.keys(entry).every(key => key === 'source')) {
      if (entry.source === 'inherit' && space) return { source: 'inherit' }
      const source = sources.find(source => source === entry.source)
      if (source) return { source }
    }
    throw new Error('请检查 Git 作者来源和自定义值。')
  }
  return {
    name: rule(policy.name, ['machine', 'actor-agent'] as const, value => value.length > 0 && value.length <= 160 && !/[<>]/.test(value)),
    email: rule(policy.email, ['machine'] as const, value => value.length <= 254 && /^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(value)),
    coauthor: rule(policy.coauthor, ['off', 'agent'] as const, value => value.length <= 300 && /^[^<>]+ <[^<>\s@]+@[^<>\s@]+>$/.test(value)),
  }
}

export function resolveGitAuthor({ actor, agent, agentOverride, space, localSpace, organization, localGlobal }: {
  actor?: string; agent?: string; agentOverride?: GitAuthorSettings; space?: GitAuthorPolicy; localSpace?: GitAuthorSettings
  organization?: GitAuthorPolicy; localGlobal?: GitAuthorSettings
}): GitAuthorSettings {
  const combinedName = [actor, agent].map(name => name?.replace(/[\x00-\x1F\x7F<>]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean).join(' + ').slice(0, 160).trim()
  function field<Source extends string>(key: keyof GitAuthorSettings, spaceRule: GitAuthorRule<Source> | undefined,
    orgRule: GitAuthorRule<Source> | undefined, resolveSource: (source: Source) => string): string {
    function value(rule: GitAuthorRule<Source> | undefined, legacy: string | undefined) {
      if (!rule) return legacy || undefined
      if (rule.source === 'inherit') return undefined
      return 'value' in rule ? rule.value : resolveSource(rule.source as Source)
    }
    return agentOverride?.[key] || (value(spaceRule, localSpace?.[key]) ?? value(orgRule, localGlobal?.[key]) ?? '')
  }
  return {
    name: field('name', space?.name, organization?.name, source => source === 'actor-agent' ? combinedName : ''),
    email: field('email', space?.email, organization?.email, () => ''),
    coauthor: field('coauthor', space?.coauthor, organization?.coauthor, source => source === 'agent' ? agentCoauthor : ''),
  }
}
