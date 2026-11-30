import type { TaskTransferPreview } from '../shared/transfer'

export interface JiraConfig { site: string; email: string; token: string }
export interface JiraAccountIdentity { accountId: string; displayName?: string }
export function normalizeJiraConfig(input: JiraConfig): JiraConfig {
  if (!input || typeof input.site !== 'string' || input.site.length > 253 || typeof input.email !== 'string' || typeof input.token !== 'string') throw new Error('Jira 连接信息无效。')
  const address = input.site.trim()
  let site: URL
  try { site = new URL(address.includes('://') ? address : `https://${address}`) } catch { throw new Error('Jira 站点地址无效。') }
  if (site.protocol !== 'https:' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/i.test(site.hostname) || site.username || site.password || site.port || site.pathname !== '/' || site.search || site.hash) throw new Error('Jira 站点必须是 https://名称.atlassian.net。')
  const email = input.email.trim(), token = input.token.trim()
  if (email.length > 254 || !/^[^\s:@]+@[^\s:@]+$/.test(email) || !token || token.length > 4096 || /[\x00-\x1f\x7f]/.test(token)) throw new Error('请配置有效的 Jira 邮箱和 API token。')
  return { site: site.origin, email, token }
}

export async function verifyJira(config: JiraConfig, request: typeof fetch = fetch): Promise<JiraAccountIdentity> {
  const validated = normalizeJiraConfig(config)
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${validated.site}/rest/api/3/myself`, { method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: `Basic ${Buffer.from(`${validated.email}:${validated.token}`).toString('base64')}` } })
    if (!response.ok) throw new Error(`Jira 身份验证失败（HTTP ${response.status}）。`)
    if (Number(response.headers.get('content-length')) > 65536 || !response.body) throw new Error('Jira 身份响应无效。')
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break
        size += value.length
        if (size > 65536) { void reader.cancel().catch(() => undefined); throw new Error('Jira 身份响应过大。') }
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const identity = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!identity || typeof identity.accountId !== 'string' || !identity.accountId || /[\s\x00-\x1f\x7f]/.test(identity.accountId) ||
        /^(unknown|anonymous)$/i.test(identity.accountId) || identity.accountId.length > 512 || identity.active !== true) throw new Error('Jira 未返回有效的活动账号。')
    const displayName = typeof identity.displayName === 'string'
      ? identity.displayName.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') || undefined : undefined
    return { accountId: identity.accountId, displayName }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Jira 身份验证超时。')
    if (error instanceof SyntaxError) throw new Error('Jira 身份响应无效。')
    if (error instanceof TypeError) throw new Error('无法连接 Jira 或请求发生重定向。')
    if (error instanceof Error && (/^Jira 身份验证失败（HTTP \d{3}）。$/.test(error.message) || ['Jira 身份响应无效。', 'Jira 身份响应过大。', 'Jira 未返回有效的活动账号。'].includes(error.message))) throw error
    throw new Error('无法验证 Jira 身份，请检查网络与凭据。')
  } finally { clearTimeout(timer) }
}

// https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
// https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/
export async function previewJira(config: JiraConfig, project: unknown, cursor: unknown, request: typeof fetch = fetch, accountId?: string): Promise<TaskTransferPreview & { nextCursor: string | null }> {
  const normalized = normalizeJiraConfig(config)
  const site = new URL(normalized.site)
  config = normalized
  if (typeof project !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(project)) throw new Error('Jira 项目标识无效。')
  if (cursor != null && (typeof cursor !== 'string' || !cursor || cursor.length > 2048)) throw new Error('Jira 分页游标无效。')
  const fields = accountId ? 'summary,description,status,priority,assignee' : 'summary,description,status,priority'
  const params = new URLSearchParams({ jql: `project = ${project.toUpperCase()} ORDER BY updated DESC`, maxResults: '100', fields })
  if (cursor) params.set('nextPageToken', cursor as string)
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${site.origin}/rest/api/3/search/jql?${params}`, { method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: `Basic ${Buffer.from(`${config.email}:${config.token}`).toString('base64')}` } })
    if (!response.ok) throw new Error(`Jira 请求失败（HTTP ${response.status}），请检查账户、权限或稍后重试。`)
    if (Number(response.headers.get('content-length')) > 4 * 1024 * 1024 || !response.body) throw new Error('Jira 响应为空或超过 4 MB。')
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0
    try { while (true) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > 4 * 1024 * 1024) { await reader.cancel(); throw new Error('Jira 响应超过 4 MB。') }; chunks.push(value) } } finally { reader.releaseLock() }
    const bytes = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    const data = JSON.parse(new TextDecoder().decode(bytes))
    if (!Array.isArray(data.issues) || data.issues.length > 100 || (data.nextPageToken != null && (typeof data.nextPageToken !== 'string' || !data.nextPageToken || data.nextPageToken.length > 2048 || data.nextPageToken === cursor))) throw new Error('Jira 响应格式无效。')
    const items: TaskTransferPreview['items'] = []; const errors: string[] = []
    for (const [index, issue] of data.issues.entries()) {
      try {
        const key = typeof issue?.key === 'string' ? issue.key.toUpperCase() : ''
        const fields = issue?.fields
        if (!/^[A-Z0-9][A-Z0-9_-]{0,119}$/.test(key) || typeof fields?.summary !== 'string' || !fields.summary.trim() || fields.summary.length > 200 || fields.summary.includes('\0')) throw new Error()
        // Jira v3 descriptions use ADF; extract text with bounded traversal. Formatting and attachments are not copied.
        const pieces: string[] = []; let seen = 0
        function visit(node: any, depth: number): void {
          if (!node || typeof node !== 'object' || depth > 32 || ++seen > 10000) throw new Error()
          if (node.type === 'text') { if (typeof node.text !== 'string') throw new Error(); pieces.push(node.text) }
          if (node.type === 'hardBreak') pieces.push('\n')
          if (node.content !== undefined) { if (!Array.isArray(node.content)) throw new Error(); for (const child of node.content) visit(child, depth + 1) }
          if (['paragraph', 'heading', 'listItem'].includes(node.type)) pieces.push('\n')
        }
        if (fields.description != null) visit(fields.description, 0)
        const description = pieces.join('').trim()
        if (description.length > 24000 || description.includes('\0')) throw new Error()
        const status = ({ new: 'todo', indeterminate: 'doing', done: 'done' } as Record<string, string>)[fields.status?.statusCategory?.key]
        const priorities: Record<string, 'urgent' | 'high' | 'medium' | 'low' | 'lowest'> = { highest: 'urgent', high: 'high', medium: 'medium', low: 'low', lowest: 'lowest' }
        const priority = typeof fields.priority?.name === 'string' && Object.hasOwn(priorities, fields.priority.name.toLowerCase()) ? priorities[fields.priority.name.toLowerCase()] : undefined
        items.push({ title: fields.summary, description, status, priority,
          ...(accountId && fields.assignee?.accountId === accountId ? { assignedToImporter: true as const } : {}),
          external: { provider: 'jira', id: key, url: `${site.origin}/browse/${encodeURIComponent(key)}` },
        })
      } catch { errors.push(`第 ${index + 1} 条 Jira 工作项格式无效。`) }
    }
    return { items, errors, nextCursor: data.nextPageToken ?? null }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Jira 请求超时，请重试。')
    if (error instanceof SyntaxError) throw new Error('Jira 响应格式无效。')
    if (error instanceof TypeError) throw new Error('无法连接 Jira 或请求发生重定向。')
    if (error instanceof Error && (/^Jira 请求失败（HTTP \d{3}），请检查账户、权限或稍后重试。$/.test(error.message) || ['Jira 响应为空或超过 4 MB。', 'Jira 响应超过 4 MB。', 'Jira 响应格式无效。'].includes(error.message))) throw error
    throw new Error('无法读取 Jira 工作项，请检查网络与权限。')
  } finally { clearTimeout(timer) }
}
