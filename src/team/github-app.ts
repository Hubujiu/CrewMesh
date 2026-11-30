import { sign } from 'node:crypto'

export type GitHubIssue = { number: number; title: string; body: string; state: 'open' | 'closed'; updatedAt: number; assignees?: { id: number; login: string }[] }
export type GitHubActor = { accessToken: string; id: number }
export interface GitHubAppProvider {
  check(teamId: string, repository: string): Promise<{ private: boolean }>
  issues(teamId: string, repository: string, page: number, since?: string): Promise<{ items: GitHubIssue[]; hasNext: boolean }>
  createIssue(teamId: string, repository: string, input: { title: string; body: string; assignees?: string[] }, actor?: GitHubActor): Promise<GitHubIssue>
  updateIssue(teamId: string, repository: string, number: number, input: { title?: string; body?: string; state?: 'open' | 'closed'; assignees?: string[] }, actor?: GitHubActor): Promise<GitHubIssue>
  addAssignee?(teamId: string, repository: string, number: number, login: string): Promise<GitHubIssue>
  removeAssignee?(teamId: string, repository: string, number: number, login: string): Promise<GitHubIssue>
  getIssue?(teamId: string, repository: string, number: number): Promise<GitHubIssue>
  ensureUserComment?(teamId: string, repository: string, number: number, input: { body: string; marker: string }, actor: GitHubActor): Promise<void>
  ensureBacklink(teamId: string, repository: string, number: number, input: { body: string; marker: string }): Promise<void>
  setup(teamId: string, owner: string): { configured: boolean; installUrl?: string }
}
export class GitHubAppError extends Error {
  constructor(message: string, public status: number) { super(message); this.name = 'GitHubAppError' }
}
type Json = Record<string, any>
const bad = (message: string, status = 400): never => { throw new GitHubAppError(message, status) }
const ownerPattern = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i
const repoPattern = /^(?!\.\.?$)[a-z0-9_.-]{1,100}$/i
const loginPattern = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i
const validAssignees = (value: unknown) => value === undefined || (Array.isArray(value) && value.length <= 100 && value.every(login => typeof login === 'string' && loginPattern.test(login)))
function issue(value: Json): GitHubIssue {
  const updatedAt = Date.parse(value.updated_at)
  if (!Number.isSafeInteger(value.number) || value.number < 1 || typeof value.title !== 'string' || (value.body !== null && typeof value.body !== 'string') || !['open', 'closed'].includes(value.state) || !Number.isFinite(updatedAt)) return bad('Invalid response from GitHub', 502)
  if (value.assignees !== undefined && (!Array.isArray(value.assignees) || value.assignees.some((a: any) => !a || !Number.isSafeInteger(a.id) || a.id < 1 || typeof a.login !== 'string' || !loginPattern.test(a.login)))) return bad('Invalid response from GitHub', 502)
  return { number: value.number, title: value.title, body: value.body ?? '', state: value.state, updatedAt, ...(value.assignees === undefined ? {} : { assignees: value.assignees.map((a: any) => ({ id: a.id, login: a.login })) }) }
}
function numberValid(n: number): void { if (!Number.isSafeInteger(n) || n < 1) bad('Invalid issue number') }
export function createGitHubAppProvider(options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {}): GitHubAppProvider {
  const env = options.env ?? process.env
  const requestFetch = options.fetch ?? fetch
  const appId = env.CREWMESH_GITHUB_APP_ID ?? ''
  const key = env.CREWMESH_GITHUB_APP_PRIVATE_KEY ?? ''
  const slug = env.CREWMESH_GITHUB_APP_SLUG ?? ''
  let bindings: Record<string, unknown> = {}
  try { const parsed = JSON.parse(env.CREWMESH_GITHUB_APP_BINDINGS ?? '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) bindings = parsed } catch { /* Unconfigured bindings fail closed. */ }
  const configured = /^[1-9]\d*$/.test(appId) && !!key
  const tokens = new Map<string, { token: string; expires: number }>()
  function authorize(teamId: string, owner: string): void {
    if (!ownerPattern.test(owner) || !teamId || !Object.hasOwn(bindings, owner.toLowerCase()) || bindings[owner.toLowerCase()] !== teamId) bad('GitHub owner is not configured for this team', 403)
    if (!configured) bad('GitHub App is not configured', 503)
  }
  function repositoryParts(teamId: string, repository: string): { owner: string; repo: string; path: string } {
    if (typeof repository !== 'string') return bad('Invalid repository')
    const parts = repository.split('/')
    if (parts.length !== 2 || !ownerPattern.test(parts[0]) || !repoPattern.test(parts[1])) return bad('Invalid repository')
    const [owner, repo] = parts; authorize(teamId, owner)
    return { owner, repo, path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` }
  }
  async function call(path: string, token: string, method = 'GET', data?: unknown): Promise<{ data: any; response: Response }> {
    let response: Response
    try {
      response = await requestFetch(`https://api.github.com${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'CrewMesh', ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) })
    } catch { return bad('GitHub request failed', 502) }
    if (!response.ok) return bad(response.status === 404 ? 'GitHub resource not found or inaccessible' : response.status === 403 ? 'GitHub access denied' : response.status === 429 ? 'GitHub rate limit exceeded' : 'GitHub request failed', [403, 404, 429].includes(response.status) ? response.status : 502)
    try {
      const limit = 12 * 1024 * 1024
      const length = response.headers.get('content-length')
      if (length && /^\d+$/.test(length) && Number(length) > limit) return bad('Invalid response from GitHub', 502)
      if (!response.body) return bad('Invalid response from GitHub', 502)
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) { await reader.cancel(); return bad('Invalid response from GitHub', 502) }
        chunks.push(value)
      }
      return { data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))), response }
    } catch { return bad('Invalid response from GitHub', 502) }
  }
  function jwt(): string {
    const now = Math.floor(Date.now() / 1000)
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const payload = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: appId })}`
    try { return `${payload}.${sign('RSA-SHA256', Buffer.from(payload), key).toString('base64url')}` } catch { return bad('GitHub App configuration is invalid', 503) }
  }
  async function token(teamId: string, repository: string, permission: 'read' | 'write'): Promise<{ path: string; auth: string }> {
    const { owner, repo, path } = repositoryParts(teamId, repository)
    const cacheKey = `${teamId}\0${owner.toLowerCase()}\0${repo.toLowerCase()}\0${permission}`
    const cached = tokens.get(cacheKey)
    if (cached && cached.expires > Date.now() + 60000) return { path, auth: cached.token }
    const appJwt = jwt()
    const installation = await call(`${path}/installation`, appJwt)
    if (!Number.isSafeInteger(installation.data?.id) || installation.data.id < 1) return bad('Invalid response from GitHub', 502)
    const result = await call(`/app/installations/${installation.data.id}/access_tokens`, appJwt, 'POST', { repositories: [repo], permissions: { issues: permission } })
    const expires = Date.parse(result.data?.expires_at)
    if (typeof result.data?.token !== 'string' || !/^[A-Za-z0-9_.-]{1,8192}$/.test(result.data.token) || !Number.isFinite(expires) || expires <= Date.now()) return bad('Invalid response from GitHub', 502)
    if (tokens.size >= 200) tokens.delete(tokens.keys().next().value!)
    tokens.set(cacheKey, { token: result.data.token, expires })
    return { path, auth: result.data.token }
  }
  function actorToken(teamId: string, repository: string, actor: GitHubActor): { path: string; auth: string } {
    const { path } = repositoryParts(teamId, repository)
    if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1 || typeof actor.accessToken !== 'string' || !/^[A-Za-z0-9_.-]{1,8192}$/.test(actor.accessToken)) return bad('Invalid GitHub actor')
    return { path, auth: actor.accessToken }
  }
  return {
    setup(teamId, owner) {
      if (typeof owner !== 'string' || !ownerPattern.test(owner) || !Object.hasOwn(bindings, owner.toLowerCase()) || bindings[owner.toLowerCase()] !== teamId || !configured) return { configured: false }
      return { configured: true, ...(/^[a-z0-9-]{1,100}$/i.test(slug) ? { installUrl: `https://github.com/apps/${encodeURIComponent(slug)}/installations/new` } : {}) }
    },
    async check(teamId, repository) {
      const { path, auth } = await token(teamId, repository, 'read')
      const { data } = await call(path, auth)
      if (typeof data?.private !== 'boolean') return bad('Invalid response from GitHub', 502)
      return { private: data.private }
    },
    async issues(teamId, repository, page, since) {
      if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || (since !== undefined && (!Number.isFinite(Date.parse(since)) || since.length > 40))) return bad('Invalid issue query')
      const { path, auth } = await token(teamId, repository, 'read')
      const query = new URLSearchParams({ state: 'all', per_page: '100', page: String(page), ...(since ? { since } : {}) })
      const { data, response } = await call(`${path}/issues?${query}`, auth)
      if (!Array.isArray(data)) return bad('Invalid response from GitHub', 502)
      return { items: data.filter(item => !item.pull_request).map(issue), hasNext: /(?:^|,)\s*<[^>]+>;\s*rel="next"/.test(response.headers.get('link') ?? '') }
    },
    async getIssue(teamId, repository, number) {
      numberValid(number)
      const { path, auth } = await token(teamId, repository, 'read')
      const { data } = await call(`${path}/issues/${number}`, auth)
      if (data?.pull_request) return bad('GitHub resource is not an issue', 404)
      return issue(data)
    },
    async addAssignee(teamId, repository, number, login) {
      numberValid(number)
      if (typeof login !== 'string' || !loginPattern.test(login)) return bad('Invalid assignee')
      const { path, auth } = await token(teamId, repository, 'write')
      return issue((await call(`${path}/issues/${number}/assignees`, auth, 'POST', { assignees: [login] })).data)
    },
    async removeAssignee(teamId, repository, number, login) {
      numberValid(number)
      if (typeof login !== 'string' || !loginPattern.test(login)) return bad('Invalid assignee')
      const { path, auth } = await token(teamId, repository, 'write')
      return issue((await call(`${path}/issues/${number}/assignees`, auth, 'DELETE', { assignees: [login] })).data)
    },
    async createIssue(teamId, repository, input, actor) {
      if (!input || typeof input.title !== 'string' || !input.title.trim() || input.title.length > 256 || typeof input.body !== 'string' || input.body.length > 65536 || !validAssignees(input.assignees)) return bad('Invalid issue')
      const { path, auth } = actor ? actorToken(teamId, repository, actor) : await token(teamId, repository, 'write')
      return issue((await call(`${path}/issues`, auth, 'POST', input)).data)
    },
    async updateIssue(teamId, repository, number, input, actor) {
      numberValid(number)
      if (!input || (input.title !== undefined && (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 256)) || (input.body !== undefined && (typeof input.body !== 'string' || input.body.length > 65536)) || (input.state !== undefined && !['open', 'closed'].includes(input.state)) || !validAssignees(input.assignees)) return bad('Invalid issue')
      const { path, auth } = actor ? actorToken(teamId, repository, actor) : await token(teamId, repository, 'write')
      const body = { ...(input.title !== undefined && { title: input.title }), ...(input.body !== undefined && { body: input.body }), ...(input.state !== undefined && { state: input.state }), ...(input.assignees !== undefined && { assignees: input.assignees }) }
      return issue((await call(`${path}/issues/${number}`, auth, 'PATCH', body)).data)
    },
    async ensureUserComment(teamId, repository, number, input, actor) {
      numberValid(number)
      if (!input || typeof input.marker !== 'string' || !input.marker || input.marker.length > 512 || typeof input.body !== 'string' || !input.body.includes(input.marker) || input.body.length > 65536) return bad('Invalid comment')
      const { path, auth } = actorToken(teamId, repository, actor)
      const commentsPath = `${path}/issues/${number}/comments`
      let next = `${commentsPath}?per_page=100&page=1`
      const seen = new Set<string>()
      for (let page = 1; page <= 100; page++) {
        if (seen.has(next)) return bad('Invalid GitHub pagination', 502)
        seen.add(next)
        const { data, response } = await call(next, auth)
        if (!Array.isArray(data)) return bad('Invalid response from GitHub', 502)
        if (data.some(comment => comment.user?.id === actor.id && (comment.performed_via_github_app == null || String(comment.performed_via_github_app.id) === appId) && typeof comment.body === 'string' && comment.body.includes(input.marker))) return
        const match = /(?:^|,)\s*<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')
        if (!match) { await call(commentsPath, auth, 'POST', { body: input.body }); return }
        let url: URL
        try { url = new URL(match[1]) } catch { return bad('Invalid GitHub pagination', 502) }
        if (url.origin !== 'https://api.github.com' || url.pathname !== commentsPath || url.username || url.password || url.hash) return bad('Invalid GitHub pagination', 502)
        next = `${url.pathname}${url.search}`
      }
      bad('Too many GitHub comments to verify comment', 502)
    },
    async ensureBacklink(teamId, repository, number, input) {
      numberValid(number)
      if (!input || typeof input.marker !== 'string' || !input.marker || input.marker.length > 512 || typeof input.body !== 'string' || !input.body.includes(input.marker) || input.body.length > 65536) return bad('Invalid backlink')
      const { path, auth } = await token(teamId, repository, 'write')
      for (let page = 1; page <= 100; page++) {
        const { data, response } = await call(`${path}/issues/${number}/comments?per_page=100&page=${page}`, auth)
        if (!Array.isArray(data)) return bad('Invalid response from GitHub', 502)
        if (data.some(comment => (String(comment.performed_via_github_app?.id) === appId ||
          (/^[a-z0-9-]{1,100}$/i.test(slug) && comment.user?.type === 'Bot' && typeof comment.user.login === 'string' && comment.user.login.toLowerCase() === `${slug.toLowerCase()}[bot]`)) &&
          typeof comment.body === 'string' && comment.body.includes(input.marker))) return
        if (!/(?:^|,)\s*<[^>]+>;\s*rel="next"/.test(response.headers.get('link') ?? '')) { await call(`${path}/issues/${number}/comments`, auth, 'POST', { body: input.body }); return }
      }
      bad('Too many GitHub comments to verify backlink', 502)
    },
  }
}
