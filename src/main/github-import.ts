import type { TaskTransferPreview } from '../shared/transfer'

export interface GithubRepository { fullName: string; private: boolean }
export interface GithubPage<T> { items: T[]; hasNext: boolean }
const limit = 4 * 1024 * 1024
// https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user
// https://docs.github.com/en/rest/issues/issues#list-repository-issues
async function githubGet(path: string, token: string, request: typeof fetch): Promise<{ data: unknown; hasNext: boolean }> {
  if (!/^[a-zA-Z0-9_-]{1,512}$/.test(token)) throw new Error('请配置 GitHub 连接器密钥后重新启动 CrewMesh。')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`https://api.github.com${path}`, { method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' } })
    if (!response.ok) throw new Error(`GitHub 请求失败（HTTP ${response.status}），请检查密钥、权限或速率限制。`)
    const length = Number(response.headers.get('content-length'))
    if (length > limit) throw new Error('GitHub 响应超过 4 MB。')
    if (!response.body) throw new Error('GitHub 响应为空。')
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0
    try { while (true) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > limit) { await reader.cancel(); throw new Error('GitHub 响应超过 4 MB。') }; chunks.push(value) } }
    finally { reader.releaseLock() }
    const bytes = new Uint8Array(total); let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return { data, hasNext: /(?:^|,)\s*<[^>]+>;\s*rel="next"/.test(response.headers.get('link') ?? '') }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('GitHub 请求超时，请重试。')
    if (error instanceof SyntaxError) throw new Error('GitHub 返回了无效响应。')
    if (error instanceof TypeError) throw new Error('无法连接 GitHub 或请求发生重定向。')
    throw error
  } finally { clearTimeout(timer) }
}
function githubArray(data: unknown): unknown[] {
  if (!Array.isArray(data) || data.length > 100) throw new Error('GitHub 响应格式无效。')
  return data
}
export async function githubIdentity(token: string, request: typeof fetch = fetch): Promise<{ login: string }> {
  const { data } = await githubGet('/user', token, request)
  if (!data || typeof data !== 'object' || !('login' in data) || typeof data.login !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(data.login)) throw new Error('GitHub 用户信息格式无效。')
  return { login: data.login }
}
function pageNumber(page: unknown): number {
  if (!Number.isInteger(page) || (page as number) < 1 || (page as number) > 1000) throw new Error('GitHub 页码无效。')
  return page as number
}
export async function githubRepositories(page: unknown, token: string, request: typeof fetch = fetch): Promise<GithubPage<GithubRepository>> {
  const result = await githubGet(`/user/repos?per_page=100&page=${pageNumber(page)}&sort=updated`, token, request)
  return { items: githubArray(result.data).map((raw: any) => {
    if (!raw || typeof raw.full_name !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw.full_name) || raw.full_name.length > 201 || typeof raw.private !== 'boolean') throw new Error('GitHub 仓库格式无效。')
    return { fullName: raw.full_name, private: raw.private }
  }), hasNext: result.hasNext && (page as number) < 1000 }
}
export async function githubIssues(repository: unknown, page: unknown, token: string, request: typeof fetch = fetch): Promise<TaskTransferPreview & { hasNext: boolean }> {
  if (typeof repository !== 'string' || repository.length > 201 || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) throw new Error('GitHub 仓库名称无效。')
  const [owner, repo] = repository.split('/')
  const result = await githubGet(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=all&per_page=100&page=${pageNumber(page)}&sort=updated&direction=desc`, token, request)
  const items: TaskTransferPreview['items'] = []; const errors: string[] = []
  for (const [index, raw] of githubArray(result.data).entries()) {
    const issue = raw as any
    if (issue?.pull_request) continue
    try {
      if (!issue || !Number.isSafeInteger(issue.id) || issue.id < 1 || typeof issue.title !== 'string' || !issue.title.trim() || issue.title.length > 200 || issue.title.includes('\0') || (issue.body != null && (typeof issue.body !== 'string' || issue.body.length > 24000 || issue.body.includes('\0'))) || !['open', 'closed'].includes(issue.state)) throw new Error()
      const url = new URL(issue.html_url)
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || issue.html_url.length > 2048) throw new Error()
      items.push({ title: issue.title, description: issue.body ?? '', status: issue.state === 'closed' ? 'done' : 'todo', external: { provider: 'github', id: String(issue.id), url: issue.html_url } })
    } catch { errors.push(`第 ${index + 1} 条 GitHub issue 格式无效。`) }
  }
  return { items, errors, hasNext: result.hasNext && (page as number) < 1000 }
}
