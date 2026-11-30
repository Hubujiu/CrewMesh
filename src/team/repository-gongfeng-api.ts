import { gongfengUrl } from '../shared/gitlab.js'
import type { RepositoryIssueNumber, RepositoryReference } from '../shared/gitlab.js'
import { GitLabError, gitLabId, gitLabIdentity, gitLabObject, gitLabPath, gitLabTime, gitLabToken, normalizeGitLabNote } from './gitlab-contract.js'
import type { GitLabClient, GitLabIssue, GitLabProject, IssueInput } from './gitlab-contract.js'

const bad = () => new GitLabError(502, '工蜂返回了无法确认的响应。')
const iidNumber = (value: RepositoryIssueNumber) => {
  const n = typeof value === 'number' ? value : /^[1-9]\d{0,15}$/.test(value) ? Number(value) : NaN
  if (!gitLabId(n)) throw new GitLabError(400, '工蜂编号无效。')
  return n
}

export function createGongfengApi(options: { fetch?: typeof fetch } = {}) {
  async function request(client: GitLabClient, path: string, method = 'GET', data?: unknown, query: Record<string, string | number> = {}) {
    if (client.instance !== gongfengUrl || !gitLabToken(client.token) || !path.startsWith('/')) throw new GitLabError(400, '工蜂连接无效。')
    const body = data === undefined ? undefined : JSON.stringify(data)
    if (body && Buffer.byteLength(body) > 1024 * 1024) throw new GitLabError(400, '工蜂请求内容过大。')
    const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]))
    let response: Response
    try { response = await (options.fetch ?? fetch)(`${gongfengUrl}/api/v3${path}${params.size ? `?${params}` : ''}`, { method, redirect: 'error', signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json', 'PRIVATE-TOKEN': client.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body }) }
    catch { throw new GitLabError(503, '无法连接工蜂。') }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      const message = response.status === 401 ? '腾讯工蜂访问令牌无效或已过期。'
        : response.status === 403 ? '腾讯工蜂项目权限不足，请检查令牌权限和项目角色。'
          : `腾讯工蜂请求失败（HTTP ${response.status}）。`
      throw new GitLabError(response.status, message)
    }
    const nextHeader = response.headers.get('X-Next-Page')
    const next = nextHeader === null ? undefined : nextHeader === '' ? 0 : Number(nextHeader)
    if (!response.body || response.status === 204) return { value: undefined, next }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 4 * 1024 * 1024) throw bad(); chunks.push(part.value) }
      const text = Buffer.concat(chunks).toString('utf8')
      return { value: text.trim() ? JSON.parse(text) as unknown : undefined, next }
    } catch (error) { void reader.cancel().catch(() => {}); throw error instanceof GitLabError ? error : bad() } finally { reader.releaseLock() }
  }
  const projectPath = (project: RepositoryReference) => {
    if (!gitLabId(project.id) || !gitLabPath(project.path)) throw new GitLabError(400, '工蜂项目无效。')
    return `/projects/${project.id}`
  }
  const checkedIssue = (raw: unknown, project: RepositoryReference, expected?: number): GitLabIssue => {
    const item = gitLabObject(raw)
    if (!item || !gitLabId(item.id) || !gitLabId(item.iid) || item.project_id !== project.id || (expected !== undefined && item.iid !== expected) || typeof item.title !== 'string' || item.title.length > 2048 || !(item.description === null || typeof item.description === 'string') || (item.state !== 'opened' && item.state !== 'closed')) throw bad()
    const updatedAt = gitLabTime(item.updated_at)
    if (!updatedAt) throw bad()
    const author = gitLabIdentity(item.author)
    const users = Array.isArray(item.assignees) ? item.assignees : item.assignee ? [item.assignee] : []
    return { iid: item.iid, title: item.title, description: item.description ?? '', state: item.state, updatedAt, assignees: users.slice(0, 50).flatMap(user => gitLabIdentity(user) ?? []), confidential: item.confidential === true, privacyKnown: typeof item.confidential === 'boolean', author, authorId: author?.id }
  }
  const page = <T>(result: { value: unknown; next?: number }, cursor: number, limit: number, parse: (value: unknown) => T) => {
    if (!Array.isArray(result.value) || result.value.length > limit) throw bad()
    const next = result.next === undefined ? (result.value.length === limit ? cursor + 1 : undefined) : result.next === 0 ? undefined : result.next
    if (next !== undefined && (!gitLabId(next) || next <= cursor || next > 500)) throw bad()
    return { values: result.value.map(parse), next }
  }
  const validCursor = (cursor: number) => { if (!gitLabId(cursor) || cursor > 500) throw new GitLabError(400, '工蜂页码无效。') }
  const issueRecord = async (client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber) => {
    const id = iidNumber(iid), raw = (await request(client, `${projectPath(project)}/issues/iid/${id}`)).value
    const issue = checkedIssue(raw, project, id), record = gitLabObject(raw)!
    if (!issue.privacyKnown || issue.confidential) throw new GitLabError(403, '工蜂议题私密或隐私状态无法确认。')
    return record.id as number
  }
  const target = async (client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, kind: 'issue' | 'merge') => {
    if (kind === 'issue') return `${projectPath(project)}/issues/${await issueRecord(client, project, iid)}`
    const n = iidNumber(iid), record = gitLabObject((await request(client, `${projectPath(project)}/merge_request/iid/${n}`)).value)
    if (!record || !gitLabId(record.id) || record.iid !== n || record.target_project_id !== project.id) throw bad()
    return `${projectPath(project)}/merge_requests/${record.id}`
  }
  const issueNotePath = async (client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, id: number) => {
    if (!gitLabId(id)) throw new GitLabError(400, '评论 ID 无效。')
    return `${await target(client, project, iid, 'issue')}/notes/${id}`
  }
  const checkedNote = (value: unknown) => normalizeGitLabNote(value) ?? (() => { throw bad() })()
  const issueData = (input: IssueInput) => {
    const ids = input.assignee_ids
    if (ids?.some(id => !gitLabId(id)) || (ids?.length ?? 0) > 10) throw new GitLabError(400, '工蜂处理人 ID 无效。')
    return { title: input.title, description: input.description, state_event: input.state_event, assignee_ids: ids?.join(',') }
  }
  return {
    async identity(client: GitLabClient) { return gitLabIdentity((await request(client, '/user')).value) ?? (() => { throw bad() })() },
    async project(client: GitLabClient, name: number | string): Promise<GitLabProject> {
      if (!gitLabId(name) && !gitLabPath(name)) throw new GitLabError(400, '请输入工蜂项目 ID 或完整路径。')
      const item = gitLabObject((await request(client, `/projects/${encodeURIComponent(name)}`)).value)
      if (!item || !gitLabId(item.id) || !gitLabPath(item.path_with_namespace) || (typeof name === 'number' ? item.id !== name : item.path_with_namespace.toLowerCase() !== name.toLowerCase())) throw bad()
      const visibility = item.visibility_level === 0 ? 'private' : item.visibility_level === 10 ? 'internal' : item.visibility_level === 20 ? 'public' : undefined
      if (!visibility) throw bad()
      return { id: item.id, path: item.path_with_namespace, visibility }
    },
    async hook(client: GitLabClient, project: RepositoryReference, input: { url: string; token: string; push: boolean; merges: boolean }) {
      const path = `${projectPath(project)}/hooks`; let existing: number | undefined
      for (let cursor = 1; cursor <= 10; cursor++) {
        const result = page(await request(client, path, 'GET', undefined, { page: cursor, per_page: 100 }), cursor, 100, value => gitLabObject(value) ?? (() => { throw bad() })())
        const match = result.values.find(item => item.url === input.url)
        if (match) { if (!gitLabId(match.id)) throw bad(); existing = match.id; break }
        if (!result.next) break
        if (cursor === 10) throw new GitLabError(422, '工蜂 WebHook 数量过多。')
      }
      const saved = gitLabObject((await request(client, existing ? `${path}/${existing}` : path, existing ? 'PUT' : 'POST', { url: input.url, token: input.token, push_events: input.push, issues_events: true, note_events: true, merge_requests_events: input.merges })).value)
      if (!gitLabId(saved?.id) || (saved.project_id !== undefined && saved.project_id !== project.id)) throw bad()
      return saved.id
    },
    async removeHook(client: GitLabClient, project: RepositoryReference, id: number) { if (!gitLabId(id)) throw new GitLabError(400, 'WebHook ID 无效。'); try { await request(client, `${projectPath(project)}/hooks/${id}`, 'DELETE') } catch (error) { if (!(error instanceof GitLabError && error.status === 404)) throw error } },
    async issues(client: GitLabClient, project: RepositoryReference, cursor: number, search?: string) { validCursor(cursor); const result = page(await request(client, `${projectPath(project)}/issues`, 'GET', undefined, { page: cursor, per_page: 40 }), cursor, 40, value => checkedIssue(value, project)); return { ...result, values: search ? result.values.filter(item => item.title.includes(search) || item.description.includes(search)) : result.values } },
    async issue(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber) { const n = iidNumber(iid); return checkedIssue((await request(client, `${projectPath(project)}/issues/iid/${n}`)).value, project, n) },
    async createIssue(client: GitLabClient, project: RepositoryReference, input: IssueInput) { return checkedIssue((await request(client, `${projectPath(project)}/issues`, 'POST', { ...issueData(input), confidential: false })).value, project) },
    async updateIssue(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, input: IssueInput) { const n = iidNumber(iid); await issueRecord(client, project, n); return checkedIssue((await request(client, `${projectPath(project)}/issues/iid/${n}`, 'PUT', issueData(input))).value, project, n) },
    async notes(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, cursor: number, kind: 'issue' | 'merge' = 'issue') {
      validCursor(cursor)
      return page(await request(client, `${await target(client, project, iid, kind)}/notes`, 'GET', undefined, { page: cursor, per_page: 60 }), cursor, 60, checkedNote)
    },
    async note(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, id: number) {
      const path = await issueNotePath(client, project, iid, id)
      try {
        const note = checkedNote((await request(client, path)).value)
        if (note.id !== id) throw bad()
        return note
      } catch (error) {
        if (!(error instanceof GitLabError && error.status === 404)) throw error
      }
    },
    async createNote(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, body: string, kind: 'issue' | 'merge' = 'issue') {
      return checkedNote((await request(client, `${await target(client, project, iid, kind)}/notes`, 'POST', { body })).value)
    },
    async changeNote(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, id: number, body?: string) {
      const path = await issueNotePath(client, project, iid, id)
      if (body !== undefined) {
        await request(client, path, 'PUT', { body })
        return
      }
      try {
        await request(client, path, 'DELETE')
      } catch (error) {
        if (!(error instanceof GitLabError)) throw error
        if (error.status === 405) throw new GitLabError(422, '腾讯工蜂拒绝了通过 API 删除评论，请在项目中处理。')
        if (error.status !== 404) throw error
        // Distinguish a previously removed comment from a deployment without the DELETE route.
        try { await request(client, path) }
        catch (lookupError) {
          if (lookupError instanceof GitLabError && lookupError.status === 404) return
          throw lookupError
        }
        throw new GitLabError(422, '腾讯工蜂保留了该评论，请在项目中删除。')
      }
    },
  }
}
