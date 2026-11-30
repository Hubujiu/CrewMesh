import { giteeUrl, gitCodeUrl } from '../shared/gitlab.js'
import type { GitLabIdentity, RepositoryIssueNumber, RepositoryReference } from '../shared/gitlab.js'
import { GitLabError, gitLabId, gitLabObject, gitLabPath, gitLabTime, gitLabToken } from './gitlab-contract.js'
import type { GitLabClient, GitLabIssue, GitLabNote, GitLabProject, IssueInput } from './gitlab-contract.js'

const bad = () => new GitLabError(502, '代码托管平台返回了无法确认的响应。')
const number = (value: unknown): value is RepositoryIssueNumber => gitLabId(value) || (typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
const accountId = (value: unknown): value is string | number => gitLabId(value) || (typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
function boolean(value: unknown) {
  if (value === true || value === 'true' || value === 1) return true
  if (value === false || value === 'false' || value === 0) return false
}

export function normalizeV5Identity(value: unknown): GitLabIdentity | undefined {
  const user = gitLabObject(value)
  if (user && accountId(user.id) && typeof user.login === 'string' && /^[a-z0-9_][a-z0-9_.-]{0,127}$/i.test(user.login)) return { id: String(user.id), username: user.login }
}
export function normalizeV5Issue(value: unknown, projectId?: number): GitLabIssue | undefined {
  const item = gitLabObject(value)
  if (!item || !number(item.number) || typeof item.title !== 'string' || item.title.length > 2048 || !(typeof item.body === 'string' || item.body == null)) return
  const remoteProject = gitLabObject(item.repository)?.id
  if (projectId && remoteProject !== undefined && remoteProject !== projectId) return
  const state = item.state === 'closed' || item.state === 'rejected' ? 'closed' : ['open', 'opened', 'progressing'].includes(String(item.state)) ? 'opened' : undefined
  const updatedAt = gitLabTime(item.updated_at)
  if (!state || !updatedAt) return
  const author = normalizeV5Identity(item.user)
  const users = Array.isArray(item.assignees) ? item.assignees : item.assignee ? [item.assignee] : []
  const flags = [item.security_hole, item.private, item.confidential].map(boolean)
  const reason = item.visibility_reason
  const confidential = reason === 'confidential' || flags.includes(true)
  const privacyKnown = confidential || reason === 'public' || reason === 'other' || flags.includes(false)
  return { iid: String(item.number), title: item.title, description: item.body ?? '', state, updatedAt,
    assignees: users.slice(0, 50).flatMap(user => normalizeV5Identity(user) ?? []), confidential, privacyKnown,
    restrictedToRepository: reason === 'other', author, authorId: author?.id }
}
export function normalizeV5Note(value: unknown): GitLabNote | undefined {
  const item = gitLabObject(value), author = normalizeV5Identity(item?.user)
  const createdAt = gitLabTime(item?.created_at)
  if (!item || !author || !gitLabId(item.id) || typeof item.body !== 'string' || !createdAt) return
  return { id: item.id, body: item.body, author, createdAt, updatedAt: gitLabTime(item.updated_at) || createdAt,
    system: boolean(item.system) === true, internal: [item.internal, item.confidential, item.private].some(flag => boolean(flag) === true) }
}

export function createRepositoryV5Api(options: { fetch?: typeof fetch } = {}) {
  async function request(client: GitLabClient, path: string, method = 'GET', data?: unknown, query: Record<string, string | number> = {}) {
    const host = client.instance === giteeUrl ? giteeUrl : client.instance === gitCodeUrl ? 'https://api.gitcode.com' : undefined
    if (!host || !gitLabToken(client.token) || !path.startsWith('/')) throw new GitLabError(400, '代码托管平台连接无效。')
    const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))
    const form = client.instance === giteeUrl && method === 'PATCH' && data !== undefined
    const body = form ? new URLSearchParams(Object.entries(data as Record<string, unknown>).flatMap(([key, value]) => value === undefined ? [] : [[key, String(value)]])) : data === undefined ? undefined : JSON.stringify(data)
    let response: Response
    try { response = await (options.fetch ?? fetch)(`${host}/api/v5${path}?${params}`, { method, redirect: 'error', signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json', Authorization: `${client.instance === giteeUrl ? 'token' : 'Bearer'} ${client.token}`, ...(data === undefined ? {} : { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' }) }, body }) }
    catch { throw new GitLabError(503, '无法连接代码托管平台。') }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      const message = response.status === 401 ? '访问令牌无效或已过期。'
        : response.status === 403 ? '仓库权限不足，请检查令牌权限和项目角色。'
          : response.status === 404 ? '找不到该仓库或资源，请检查路径和令牌权限。' : `代码托管平台请求失败（HTTP ${response.status}）。`
      throw new GitLabError(response.status, message)
    }
    if (!response.body || response.status === 204) return undefined
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 4 * 1024 * 1024) throw bad(); chunks.push(value) }
      const body = Buffer.concat(chunks).toString('utf8')
      return body.trim() ? JSON.parse(body) as unknown : undefined
    } catch (error) { void reader.cancel().catch(() => {}); throw error instanceof GitLabError ? error : bad() } finally { reader.releaseLock() }
  }
  const parts = (path: string) => {
    if (!gitLabPath(path) || path.split('/').length !== 2) throw new GitLabError(400, '请输入 owner/repository 格式的仓库路径。')
    return path.split('/').map(encodeURIComponent)
  }
  const repo = (project: RepositoryReference) => `/repos/${parts(project.path).join('/')}`
  const issue = (project: RepositoryReference, iid: RepositoryIssueNumber) => { if (!number(iid)) throw new GitLabError(400, 'Issue 编号无效。'); return `${repo(project)}/issues/${encodeURIComponent(String(iid))}` }
  const page = <T>(raw: unknown, cursor: number, size: number, normalize: (x: unknown) => T | undefined) => {
    if (!Array.isArray(raw) || raw.length > size) throw bad()
    const values = raw.map(value => normalize(value) ?? (() => { throw bad() })())
    return { values, next: raw.length === size && cursor < 500 ? cursor + 1 : undefined }
  }
  const checkedIssue = (project: RepositoryReference, raw: unknown) => normalizeV5Issue(raw, project.id) ?? (() => { throw bad() })()
  const checkedNote = (raw: unknown) => normalizeV5Note(raw) ?? (() => { throw bad() })()
  const payload = (client: GitLabClient, project: RepositoryReference, input: IssueInput) => {
    const [, repo] = project.path.split('/')
    const action = input.state_event
    const state = client.instance === giteeUrl && action ? action === 'close' ? 'closed' : 'open' : action
    return { repo, title: input.title, body: input.description, state, assignee: input.assignee_names?.join(',') }
  }
  return {
    async identity(client: GitLabClient) { return normalizeV5Identity(await request(client, '/user')) ?? (() => { throw bad() })() },
    async project(client: GitLabClient, name: string | number): Promise<GitLabProject> {
      if (typeof name !== 'string') throw new GitLabError(400, '请输入 owner/repository 格式的仓库路径。')
      const item = gitLabObject(await request(client, `/repos/${parts(name).join('/')}`))
      if (!item || !gitLabId(item.id) || !gitLabPath(item.full_name) || item.full_name.toLowerCase() !== name.toLowerCase()) throw bad()
      const privateRepo = boolean(item.private), publicRepo = boolean(item.public), internalRepo = boolean(item.internal)
      if (publicRepo === true && (internalRepo === true || privateRepo === true)) throw bad()
      const visibility = internalRepo ? 'internal' : privateRepo ? 'private' : publicRepo === true || (privateRepo === false && publicRepo === undefined) ? 'public' : undefined
      if (!visibility) throw bad()
      return { id: item.id, path: item.full_name, visibility }
    },
    async hook(client: GitLabClient, project: RepositoryReference, input: { url: string; token: string; push: boolean; merges: boolean }) {
      const path = `${repo(project)}/hooks`
      let existing: number | undefined
      for (let cursor = 1; cursor <= 10; cursor++) {
        const result = page(await request(client, path, 'GET', undefined, { page: cursor, per_page: 100 }), cursor, 100, gitLabObject)
        const match = result.values.find(item => item.url === input.url)
        if (match && gitLabId(match.id)) { existing = match.id; break }
        if (!result.next) break
        if (cursor === 10) throw new GitLabError(422, 'WebHook 数量过多，无法安全检查现有配置。')
      }
      const data = { url: input.url, password: input.token, push_events: input.push, issues_events: true, note_events: true, merge_requests_events: input.merges, ...(client.instance === gitCodeUrl ? { encryption_type: 0 } : {}) }
      const saved = gitLabObject(await request(client, existing ? `${path}/${existing}` : path, existing ? 'PATCH' : 'POST', data))
      if (!gitLabId(saved?.id)) throw bad()
      return saved.id
    },
    async removeHook(client: GitLabClient, project: RepositoryReference, id: number) { if (!gitLabId(id)) throw new GitLabError(400, 'WebHook ID 无效。'); try { await request(client, `${repo(project)}/hooks/${id}`, 'DELETE') } catch (error) { if (!(error instanceof GitLabError && error.status === 404)) throw error } },
    async issues(client: GitLabClient, project: RepositoryReference, cursor: number, search?: string) {
      if (!gitLabId(cursor) || cursor > 500) throw new GitLabError(400, '页码无效。')
      const query = { page: cursor, per_page: 40, state: 'all', ...(search ? client.instance === giteeUrl ? { q: search } : { search } : {}) }
      return page(await request(client, `${repo(project)}/issues`, 'GET', undefined, query), cursor, 40, value => normalizeV5Issue(value, project.id))
    },
    async issue(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber) {
      const result = checkedIssue(project, await request(client, issue(project, iid)))
      if (result.iid !== String(iid)) throw bad()
      return result
    },
    async createIssue(client: GitLabClient, project: RepositoryReference, input: IssueInput) {
      const data = { ...payload(client, project, input), security_hole: client.instance === giteeUrl ? false : 'false' }
      return checkedIssue(project, await request(client, `/repos/${parts(project.path)[0]}/issues`, 'POST', data))
    },
    async updateIssue(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, input: IssueInput) {
      if (!number(iid)) throw new GitLabError(400, 'Issue 编号无效。')
      const path = `/repos/${parts(project.path)[0]}/issues/${encodeURIComponent(iid)}`
      const result = checkedIssue(project, await request(client, path, 'PATCH', payload(client, project, input)))
      if (result.iid !== String(iid)) throw bad()
      return result
    },
    async notes(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, cursor: number, kind: 'issue' | 'merge' = 'issue') {
      if (!gitLabId(cursor) || cursor > 500 || !number(iid)) throw new GitLabError(400, '页码或编号无效。')
      const target = kind === 'issue' ? issue(project, iid) : `${repo(project)}/pulls/${encodeURIComponent(iid)}`
      const query = { page: cursor, per_page: 60, [kind === 'merge' ? 'direction' : 'order']: 'desc' }
      return page(await request(client, `${target}/comments`, 'GET', undefined, query), cursor, 60, normalizeV5Note)
    },
    async createNote(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, body: string, kind: 'issue' | 'merge' = 'issue') { if (!number(iid)) throw new GitLabError(400, '编号无效。'); const target = kind === 'issue' ? issue(project, iid) : `${repo(project)}/pulls/${encodeURIComponent(String(iid))}`; return checkedNote(await request(client, `${target}/comments`, 'POST', { body })) },
    async changeNote(client: GitLabClient, project: RepositoryReference, _iid: RepositoryIssueNumber, id: number, body?: string) { if (!gitLabId(id)) throw new GitLabError(400, '评论 ID 无效。'); try { await request(client, `${repo(project)}/issues/comments/${id}`, body === undefined ? 'DELETE' : 'PATCH', body === undefined ? undefined : { body }) } catch (error) { if (!(body === undefined && error instanceof GitLabError && error.status === 404)) throw error } },
  }
}
