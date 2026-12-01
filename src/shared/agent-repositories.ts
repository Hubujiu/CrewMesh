export type GitRepositorySource = { kind: 'url'; url: string } | { kind: 'local'; path: string } | { kind: 'github'; repository: string }

export interface AgentRepository {
  url: string
  branch?: string
  description?: string
}

export const maxAgentRepositories = 20
export const maxRepositoryDescription = 500

export function parseAgentRepository(input: unknown): AgentRepository {
  if (!input || typeof input !== 'object') throw new Error('请填写仓库 URL。')
  const { url, branch, description } = input as Record<string, unknown>
  let parsed: URL | undefined
  if (typeof url === 'string' && url.trim().length <= 2048 && /^https:\/\//i.test(url.trim()) && !/[\s\\?#\x00-\x1f\x7f]/.test(url.trim())) {
    try { parsed = new URL(url.trim()) } catch { /* reported below */ }
  }
  if (!parsed || parsed.username || parsed.password || parsed.pathname === '/') throw new Error('请输入不含凭证的 HTTPS 仓库地址。')
  const ref = typeof branch === 'string' ? branch.trim() : ''
  if (branch !== undefined && (typeof branch !== 'string' || !ref || ref.length > 250 || ref.startsWith('-') || ref === 'HEAD' || ref === '@' ||
      /[\s~^:?*[\\\x00-\x1f\x7f]|\.\.|@\{|\.$/.test(ref) || ref.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock')))) {
    throw new Error('请输入有效的基线分支。')
  }
  if (description !== undefined && (typeof description !== 'string' || description.length > maxRepositoryDescription || /[\x00-\x1f\x7f]/.test(description))) {
    throw new Error('仓库描述过长或包含无效字符。')
  }
  return { url: parsed.href, ...(ref && { branch: ref }), ...(typeof description === 'string' && description.trim() && { description: description.trim() }) }
}

export function agentRepositoryKey(url: string): string {
  const parsed = new URL(url)
  const path = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/i, '')
  return parsed.origin + (parsed.hostname === 'github.com' ? path.toLowerCase() : path)
}

export function agentRepositoryFolder(repository: AgentRepository, index: number): string {
  const name = new URL(repository.url).pathname.replace(/\/+$/, '').split('/').at(-1)?.replace(/\.git$/i, '') ?? ''
  return `${index + 1}-${name.replace(/[^a-z0-9_-]/gi, '-').slice(0, 48) || 'repo'}`
}

export function repositorySourceLabel(source: GitRepositorySource): string {
  return source.kind === 'url' ? source.url : source.kind === 'github' ? source.repository : source.path
}
