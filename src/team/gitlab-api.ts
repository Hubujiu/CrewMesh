import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { fixedRepositoryOrigins, giteeUrl, gitCodeUrl, gongfengUrl, jiHuGitLabUrl } from '../shared/gitlab.js'
import type { GitLabIdentity, GitLabKind, RepositoryIssueNumber, RepositoryReference } from '../shared/gitlab.js'
import {
  GitLabError, gitLabId, gitLabIdentity, gitLabObject, gitLabPath, gitLabToken,
  normalizeGitLabInstance, normalizeGitLabIssue, normalizeGitLabNote,
} from './gitlab-contract.js'
import type { GitLabClient, GitLabProject, IssueInput } from './gitlab-contract.js'
import { fetchGitLabThroughProxy } from './gitlab-proxy.js'
import { createGongfengApi } from './repository-gongfeng-api.js'
import { createRepositoryV5Api } from './repository-v5-api.js'

const bad = () => new GitLabError(502, 'GitLab 返回了无法确认的响应。')

interface GitLabPage<T> { values: T[]; next?: number }
type RepositoryTarget = number | RepositoryReference
const version = 'v1'

export function createGitLabApi(options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {}) {
  const env = options.env ?? process.env
  const rawKey = env.CREWMESH_GITLAB_TOKEN_KEY ?? ''
  const key = /^[A-Za-z0-9+/]{43}=$/.test(rawKey) ? Buffer.from(rawKey, 'base64') : undefined
  const configured = key?.length === 32 && key.toString('base64') === rawKey
  const fixedOrigins: string[] = Object.values(fixedRepositoryOrigins)
  const instances = [...new Set((env.CREWMESH_GITLAB_INSTANCES ?? '').split(/[\r\n,]/).flatMap(value => normalizeGitLabInstance(value) ?? []))].filter(value => !fixedOrigins.includes(value)).slice(0, 100)
  const proxyUrl = env.CREWMESH_GITLAB_PROXY_URL
  const v5 = createRepositoryV5Api({ fetch: options.fetch })
  const gongfeng = createGongfengApi({ fetch: options.fetch })
  const adapters = new Map([[giteeUrl, v5], [gitCodeUrl, v5], [gongfengUrl, gongfeng]])
  function allowed(kind: GitLabKind, instance: string) { return kind === 'selfHosted' ? instances.includes(instance) : instance === fixedRepositoryOrigins[kind] }
  function repositoryTarget(project: RepositoryTarget): RepositoryReference {
    if (typeof project !== 'object') throw new GitLabError(400, '需要仓库的完整路径。')
    return project
  }

  async function request(client: GitLabClient, path: string, { method = 'GET', data, query }: { method?: string; data?: unknown; query?: Record<string, string | number> } = {}) {
    if (![jiHuGitLabUrl, ...instances].includes(client.instance) || !gitLabToken(client.token) || !path.startsWith('/')) throw new GitLabError(400, 'GitLab 连接无效。')
    const url = `${client.instance}/api/v4${path}${query ? `?${new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]))}` : ''}`
    const headers: Record<string, string> = { Accept: 'application/json', 'PRIVATE-TOKEN': client.token }
    if (data !== undefined) headers['Content-Type'] = 'application/json'
    const init = { method, redirect: 'error' as const, signal: AbortSignal.timeout(12000), headers, body: data === undefined ? undefined : JSON.stringify(data) }
    let response: Response
    try {
      response = !options.fetch && proxyUrl && client.instance !== jiHuGitLabUrl
        ? await fetchGitLabThroughProxy(new URL(url), proxyUrl, init) : await (options.fetch ?? fetch)(url, init)
    } catch { throw new GitLabError(503, '无法连接 GitLab，请检查实例地址、证书和团队服务网络。') }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      const message = response.status === 401 ? 'GitLab 访问令牌无效或已过期。' : response.status === 403 ? 'GitLab 项目权限不足，请检查 API 权限和项目角色。'
        : response.status === 404 ? 'GitLab 找不到项目或资源。' : `GitLab 请求失败（HTTP ${response.status}）。`
      throw new GitLabError(response.status, message)
    }
    if (!response.body || response.status === 204) return { value: undefined, next: undefined }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 4 * 1024 * 1024) throw bad()
        chunks.push(value)
      }
      const next = Number(response.headers.get('X-Next-Page'))
      return { value: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown, next: gitLabId(next) ? next : undefined }
    } catch (error) {
      void reader.cancel().catch(() => {})
      throw error instanceof GitLabError ? error : bad()
    } finally { reader.releaseLock() }
  }

  const projectPath = (project: RepositoryTarget | string) => `/projects/${encodeURIComponent(typeof project === 'object' ? project.id : project)}`
  const issuePath = (project: RepositoryTarget, iid: RepositoryIssueNumber) => `${projectPath(project)}/issues/${encodeURIComponent(iid)}`
  const checkedIssue = (raw: unknown) => normalizeGitLabIssue(raw) ?? (() => { throw bad() })()
  const checkedNote = (raw: unknown) => normalizeGitLabNote(raw) ?? (() => { throw bad() })()
  const page = <T>(raw: { value: unknown; next?: number }, parse: (datum: unknown) => T): GitLabPage<T> => {
    if (!Array.isArray(raw.value)) throw bad()
    return { values: raw.value.map(parse), next: raw.next }
  }

  return {
    configured: !!configured, instances, allowed,
    seal(token: string, context: string): string {
      if (!configured || !gitLabToken(token)) throw new GitLabError(400, '请先配置 GitLab 凭据加密密钥。')
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key!, iv)
      cipher.setAAD(Buffer.from(context, 'utf8'))
      const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
      return [version, iv, cipher.getAuthTag(), body].map(part => typeof part === 'string' ? part : part.toString('base64url')).join('.')
    },
    open(ciphertext: string, context: string): string {
      try {
        const [v, iv, tag, body, extra] = ciphertext.split('.')
        if (!configured || v !== version || extra !== undefined) throw bad()
        const decipher = createDecipheriv('aes-256-gcm', key!, Buffer.from(iv, 'base64url'))
        decipher.setAAD(Buffer.from(context, 'utf8'))
        decipher.setAuthTag(Buffer.from(tag, 'base64url'))
        const token = Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
        if (!gitLabToken(token)) throw bad()
        return token
      } catch { throw new GitLabError(401, '无法读取已保存的 GitLab 令牌，请重新绑定。') }
    },
    async identity(client: GitLabClient): Promise<GitLabIdentity> {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.identity(client)
      const account = gitLabIdentity((await request(client, '/user')).value)
      if (!account) throw bad()
      try {
        const info = gitLabObject((await request(client, '/personal_access_tokens/self')).value)
        if (info?.active === false || info?.revoked === true) throw new GitLabError(401, 'GitLab 访问令牌无效或已过期。')
        if (Array.isArray(info?.scopes) && !info.scopes.includes('api')) throw new GitLabError(422, '请为访问令牌启用 api 权限。')
        if (typeof info?.expires_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(info.expires_at)) account.expiresAt = info.expires_at
      } catch (error) { if (!(error instanceof GitLabError && [403, 404].includes(error.status))) throw error }
      return account
    },
    async project(client: GitLabClient, project: number | string): Promise<GitLabProject> {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.project(client, project)
      if (!gitLabId(project) && !gitLabPath(project)) throw new GitLabError(400, '请输入项目 ID 或完整项目路径。')
      const item = gitLabObject((await request(client, projectPath(project))).value)
      if (!item || !gitLabId(item.id) || !gitLabPath(item.path_with_namespace) || !['private', 'internal', 'public'].includes(String(item.visibility))) throw bad()
      return { id: item.id, path: item.path_with_namespace, visibility: item.visibility as GitLabProject['visibility'] }
    },
    async hook(client: GitLabClient, project: RepositoryTarget, input: { url: string; token: string; push: boolean; merges: boolean }) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.hook(client, repositoryTarget(project), input)
      const path = `${projectPath(project)}/hooks`
      const data = { url: input.url, token: input.token, push_events: input.push, merge_requests_events: input.merges, issues_events: true,
        note_events: true, confidential_issues_events: false, confidential_note_events: false, enable_ssl_verification: true }
      let cursor = 1, existing: number | undefined
      for (let i = 0; i < 10; i++) {
        const batch = page(await request(client, path, { query: { page: cursor, per_page: 100 } }), gitLabObject)
        const match = batch.values.find(item => item?.url === input.url)
        if (match && gitLabId(match.id)) { existing = match.id; break }
        if (!batch.next || batch.next <= cursor) break
        cursor = batch.next
      }
      const saved = gitLabObject((await request(client, existing ? `${path}/${existing}` : path, { method: existing ? 'PUT' : 'POST', data })).value)
      if (!gitLabId(saved?.id)) throw bad()
      return saved.id
    },
    async removeHook(client: GitLabClient, project: RepositoryTarget, hook: number) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.removeHook(client, repositoryTarget(project), hook)
      try { await request(client, `${projectPath(project)}/hooks/${hook}`, { method: 'DELETE' }) }
      catch (error) { if (!(error instanceof GitLabError && error.status === 404)) throw error }
    },
    async issues(client: GitLabClient, project: RepositoryTarget, cursor: number, search?: string) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.issues(client, repositoryTarget(project), cursor, search)
      return page(await request(client, `${projectPath(project)}/issues`, { query: { page: cursor, per_page: 40, scope: 'all', order_by: 'created_at', sort: 'desc',
        ...(search ? { search, in: 'description' } : {}) } }), checkedIssue)
    },
    async issue(client: GitLabClient, project: RepositoryTarget, iid: RepositoryIssueNumber) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.issue(client, repositoryTarget(project), iid)
      return checkedIssue((await request(client, issuePath(project, iid))).value)
    },
    async createIssue(client: GitLabClient, project: RepositoryTarget, input: IssueInput) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.createIssue(client, repositoryTarget(project), input)
      return checkedIssue((await request(client, `${projectPath(project)}/issues`, { method: 'POST', data: input })).value)
    },
    async updateIssue(client: GitLabClient, project: RepositoryTarget, iid: RepositoryIssueNumber, input: IssueInput) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.updateIssue(client, repositoryTarget(project), iid, input)
      return checkedIssue((await request(client, issuePath(project, iid), { method: 'PUT', data: input })).value)
    },
    async notes(client: GitLabClient, project: RepositoryTarget, iid: RepositoryIssueNumber, cursor: number, kind: 'issue' | 'merge' = 'issue') {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.notes(client, repositoryTarget(project), iid, cursor, kind)
      const target = kind === 'issue' ? issuePath(project, iid) : `${projectPath(project)}/merge_requests/${encodeURIComponent(iid)}`
      return page(await request(client, `${target}/notes`, { query: { page: cursor, per_page: 60, sort: 'desc' } }), checkedNote)
    },
    async gongfengNote(client: GitLabClient, project: RepositoryReference, iid: RepositoryIssueNumber, noteId: number) {
      return gongfeng.note(client, project, iid, noteId)
    },
    async createNote(client: GitLabClient, project: RepositoryTarget, iid: RepositoryIssueNumber, body: string, kind: 'issue' | 'merge' = 'issue') {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.createNote(client, repositoryTarget(project), iid, body, kind)
      const target = kind === 'issue' ? issuePath(project, iid) : `${projectPath(project)}/merge_requests/${encodeURIComponent(iid)}`
      return checkedNote((await request(client, `${target}/notes`, { method: 'POST', data: { body } })).value)
    },
    async changeNote(client: GitLabClient, project: RepositoryTarget, iid: RepositoryIssueNumber, id: number, body?: string) {
      const adapter = adapters.get(client.instance)
      if (adapter) return adapter.changeNote(client, repositoryTarget(project), iid, id, body)
      try { await request(client, `${issuePath(project, iid)}/notes/${id}`, { method: body === undefined ? 'DELETE' : 'PUT', data: body === undefined ? undefined : { body } }) }
      catch (error) { if (!(body === undefined && error instanceof GitLabError && error.status === 404)) throw error }
    },
  }
}

export type GitLabApi = ReturnType<typeof createGitLabApi>
