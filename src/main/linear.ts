import type { TaskTransferPreview } from '../shared/transfer'

export interface LinearPreview extends TaskTransferPreview { nextCursor: string | null }

const projectIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
}

async function linearConnection(cursor: unknown, token: string | undefined, request: typeof fetch, query: string, variables: Record<string, unknown>, field: 'issues' | 'projects'): Promise<{ nodes: unknown[]; nextCursor: string | null }> {
  if (!token?.trim()) throw new Error('请在启动 CrewMesh 前设置 CREWMESH_LINEAR_API_KEY。')
  if (cursor !== null && cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 2048)) throw new Error('Linear 分页游标无效。')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request('https://api.linear.app/graphql', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: token.trim() },
      body: JSON.stringify({ query, variables: { after: cursor ?? null, ...variables } }), signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Linear 请求失败（HTTP ${response.status}）。请检查 API 密钥、权限或稍后重试。`)
    const reader = response.body?.getReader()
    if (!reader) throw new Error('Linear 响应缺少正文。')
    const decoder = new TextDecoder()
    let size = 0, text = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 4 * 1024 * 1024) { void reader.cancel().catch(() => undefined); throw new Error('Linear 响应超过 4 MB。') }
        text += decoder.decode(value, { stream: true })
      }
      text += decoder.decode()
    } finally { reader.releaseLock() }
    const data = object(JSON.parse(text))
    if (Array.isArray(data?.errors) && data.errors.length) throw new Error('Linear 返回 GraphQL 错误，请检查密钥权限并重试。')
    const connection = object(object(data?.data)?.[field])
    const nodes = connection?.nodes
    const page = object(connection?.pageInfo)
    if (!Array.isArray(nodes) || nodes.length > 100 || typeof page?.hasNextPage !== 'boolean') throw new Error('Linear 返回的数据格式无效。')
    if (!page.hasNextPage) return { nodes, nextCursor: null }
    const nextCursor = page.endCursor
    if (typeof nextCursor !== 'string' || !nextCursor || nextCursor.length > 2048 || nextCursor === cursor) throw new Error('Linear 返回的分页游标无效。')
    return { nodes, nextCursor }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Linear 请求超时，请重试。')
    if (error instanceof SyntaxError) throw new Error('Linear 返回了无效响应。')
    if (error instanceof TypeError) throw new Error('无法连接 Linear，请检查网络。')
    throw error
  } finally { clearTimeout(timer) }
}

// The optional fourth argument preserves the existing injected-request API.
export async function previewLinear(cursor: unknown, token = process.env.CREWMESH_LINEAR_API_KEY, request: typeof fetch = fetch, projectId?: unknown): Promise<LinearPreview> {
  if (projectId !== undefined && (typeof projectId !== 'string' || !projectIdPattern.test(projectId))) throw new Error('Linear 项目标识无效。')
  const { nodes, nextCursor } = await linearConnection(cursor, token, request,
    `query CrewMeshIssues($after: String, $filter: IssueFilter) { issues(first: 100, after: $after, orderBy: updatedAt, filter: $filter) { nodes { id identifier title description priority url state { type } } pageInfo { hasNextPage endCursor } } }`,
    { filter: projectId === undefined ? null : { project: { id: { eq: projectId } } } }, 'issues')
  const statuses: Record<string, string> = { triage: 'triage', backlog: 'backlog', unstarted: 'todo', started: 'doing', completed: 'done', canceled: 'canceled' }
  const priorities = [undefined, 'urgent', 'high', 'medium', 'low'] as const
  const items: LinearPreview['items'] = []
  const errors: string[] = []
  for (const [index, node] of nodes.entries()) {
    try {
      const issue = object(node)
      if (!issue || typeof issue.id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(issue.id) ||
        typeof issue.title !== 'string' || !issue.title.trim() || issue.title.length > 200 || issue.title.includes('\0') ||
        (issue.description != null && (typeof issue.description !== 'string' || issue.description.length > 24000 || issue.description.includes('\0')))) {
        throw new Error('字段无效。')
      }
      if (typeof issue.url !== 'string' || issue.url.length > 2048) throw new Error('链接无效。')
      const url = new URL(issue.url)
      if (url.protocol !== 'https:' || url.hostname !== 'linear.app' || url.username || url.password) throw new Error('链接无效。')
      const status = object(issue.state)?.type
      const priority = typeof issue.priority === 'number' && Number.isInteger(issue.priority) ? priorities[issue.priority] : undefined
      items.push({
        title: issue.title, description: issue.description ?? '',
        status: typeof status === 'string' && Object.hasOwn(statuses, status) ? statuses[status] : undefined,
        priority, external: { provider: 'linear', id: issue.id, url: issue.url },
      })
    } catch { errors.push(`第 ${index + 1} 条 Linear 任务格式无效。`) }
  }
  return { items, errors, nextCursor }
}

export async function linearProjects(cursor: unknown, token = process.env.CREWMESH_LINEAR_API_KEY, request: typeof fetch = fetch): Promise<{ items: { id: string; name: string }[]; nextCursor: string | null }> {
  const { nodes, nextCursor } = await linearConnection(cursor, token, request,
    `query CrewMeshProjects($after: String) { projects(first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } }`, {}, 'projects')
  const items = nodes.map(node => {
    const project = object(node)
    if (!project || typeof project.id !== 'string' || !projectIdPattern.test(project.id) || typeof project.name !== 'string' || !project.name.trim() || project.name.length > 200 || /[\x00-\x1f\x7f]/.test(project.name)) throw new Error('Linear 返回的项目格式无效。')
    return { id: project.id, name: project.name.trim() }
  })
  return { items, nextCursor }
}
