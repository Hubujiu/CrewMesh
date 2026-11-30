import { isTapdProjectId, isTapdWorkId } from '../shared/tapd.js'

export type TapdKind = 'story' | 'bug'
export type TapdCredentials = { username: string; password: string } | { token: string }
export interface TapdRemoteItem {
  id: string
  kind: TapdKind
  projectId: string
  title: string
  description: string
  status: string
  priority?: string
  startDate?: string
  dueDate?: string
  createdAt: number
  modifiedAt: number
  secret?: boolean
  author?: string
}
export class TapdApiError extends Error {
  constructor(readonly status: number, message: string, readonly retryable = false) { super(message) }
}
const bad = () => new TapdApiError(502, 'TAPD 返回了无法确认的响应。', true)
const obj = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const validId = (value: unknown): value is string => isTapdProjectId(value) || isTapdWorkId(value)
const asId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : validId(value) ? value : undefined
const requireProjectId = (value: string) => { if (!isTapdProjectId(value)) throw new TapdApiError(400, 'TAPD 项目标识无效。'); return value }
const requireWorkId = (value: string) => { if (!isTapdWorkId(value)) throw new TapdApiError(400, 'TAPD 工作项标识无效。'); return value }
const compare = (a: string, b: string) => a.length - b.length || a.localeCompare(b)
const datetime = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return 0
  const n = Date.parse(value.replace(' ', 'T') + '+08:00')
  return Number.isFinite(n) && n > 0 ? n : 0
}
const optionalText = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 1024 ? value : undefined
const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && value !== '0000-00-00' ? value : undefined
function normalize(value: unknown, kind: TapdKind, projectId: string): TapdRemoteItem {
  const outer = obj(value), item = obj(outer?.[kind === 'story' ? 'Story' : 'Bug'])
  const id = asId(item?.id), workspace = asId(item?.workspace_id), title = item?.[kind === 'story' ? 'name' : 'title']
  if (!item || !id || !isTapdWorkId(id) || workspace !== projectId || typeof title !== 'string' || !title.length || title.length > 2048 || typeof item.status !== 'string' || !item.status.length || item.status.length > 512 || !(item.description == null || typeof item.description === 'string')) throw bad()
  const createdAt = datetime(item.created), modifiedAt = datetime(item.modified)
  if (!createdAt || !modifiedAt) throw bad()
  let secret: boolean | undefined
  if (kind === 'story') {
    if (item.secret_root_id !== undefined && item.secret_root_id !== null) {
      const root = item.secret_root_id
      if (root === '0' || root === 0 || root === '') secret = false
      else if (asId(root)) secret = true
      else throw bad()
    }
    for (const flag of [item.secret, item.is_secret]) {
      if (flag === true || flag === 1 || flag === '1') secret = true
      else if (flag === false || flag === 0 || flag === '0') secret ??= false
      else if (flag !== undefined && flag !== null && flag !== '') throw bad()
    }
  }
  return { id, kind, projectId, title, description: item.description ?? '', status: item.status, priority: optionalText(item.priority_label) ?? optionalText(item.priority), startDate: date(kind === 'story' ? item.begin : item.begin), dueDate: date(kind === 'story' ? item.due : item.deadline), createdAt, modifiedAt, secret, author: typeof item[kind === 'story' ? 'creator' : 'reporter'] === 'string' ? (item[kind === 'story' ? 'creator' : 'reporter'] as string).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 512) || undefined : undefined }
}
function chinaTime(ms: number) {
  const d = new Date(Math.floor(ms / 1000) * 1000 - 1000 + 8 * 3600_000)
  if (!Number.isFinite(d.getTime())) throw new TapdApiError(400, 'TAPD 时间无效。')
  return d.toISOString().slice(0, 19).replace('T', ' ')
}
export function createTapdApi(options: { fetch?: typeof fetch } = {}) {
  async function request(credentials: TapdCredentials, path: string, query: Record<string, string>, body?: Record<string, string>) {
    let authorization: string
    if ('token' in credentials) {
      if (typeof credentials.token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(credentials.token)) throw new TapdApiError(400, 'TAPD 凭据无效。')
      authorization = `Bearer ${credentials.token}`
    } else {
      if (typeof credentials.username !== 'string' || !credentials.username || credentials.username.length > 512 || /[:\r\n\0]/.test(credentials.username) || typeof credentials.password !== 'string' || !credentials.password || credentials.password.length > 512 || /[\r\n\0]/.test(credentials.password)) throw new TapdApiError(400, 'TAPD 凭据无效。')
      authorization = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`, 'utf8').toString('base64')}`
    }
    const params = new URLSearchParams(query), payload = body && new URLSearchParams(body)
    if (payload && Buffer.byteLength(payload.toString()) > 1024 * 1024) throw new TapdApiError(400, 'TAPD 请求内容过大。')
    let response: Response
    try { response = await (options.fetch ?? fetch)(`https://api.tapd.cn${path}${params.size ? `?${params}` : ''}`, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', Authorization: authorization, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body: payload }) }
    catch { throw new TapdApiError(503, '无法连接 TAPD。', true) }
    if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new TapdApiError(response.status, `TAPD 请求失败（HTTP ${response.status}）。`, response.status === 429 || response.status >= 500) }
    if (!response.body) throw bad()
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0
    try {
      for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 4 * 1024 * 1024) throw bad(); chunks.push(part.value) }
      const result = obj(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      if (!result || result.status !== 1) throw new TapdApiError(400, 'TAPD 拒绝了请求，请检查凭据、权限和项目设置。')
      return result.data
    } catch (error) { void reader.cancel().catch(() => {}); throw error instanceof TapdApiError ? error : bad() } finally { reader.releaseLock() }
  }
  const path = (kind: TapdKind) => kind === 'story' ? '/stories' : kind === 'bug' ? '/bugs' : (() => { throw new TapdApiError(400, 'TAPD 类型无效。') })()
  return {
    async projects(credentials: TapdCredentials, companyId?: string) {
      const data = 'token' in credentials
        ? await request(credentials, '/workspaces/user_participant_projects', {})
        : await request(credentials, '/workspaces/projects', { company_id: requireProjectId(companyId ?? ''), category: 'product,project' })
      if (!Array.isArray(data) || data.length > 10000) throw bad()
      return data.flatMap(value => { const item = obj(obj(value)?.Workspace); if (!item) throw bad(); const id = asId(item.id); if (!id || !isTapdProjectId(id) || typeof item.name !== 'string' || !item.name || item.name.length > 512) throw bad(); if (!['project', 'product'].includes(String(item.category)) || (item.status !== undefined && item.status !== null && item.status !== 'normal')) return []; return [{ id, name: item.name }] })
    },
    async items(credentials: TapdCredentials, projectId: string, kind: TapdKind, options: { cursor?: string; since?: number; title?: string } = {}) {
      requireProjectId(projectId)
      if (options.cursor !== undefined) requireWorkId(options.cursor)
      if (options.since !== undefined && (!Number.isFinite(options.since) || options.since < 0)) throw new TapdApiError(400, 'TAPD 时间无效。')
      if (options.title !== undefined && (typeof options.title !== 'string' || options.title.length > 2048)) throw new TapdApiError(400, 'TAPD 标题无效。')
      const query = { workspace_id: projectId, limit: '100', order: 'id asc', ...(options.cursor ? { cursor: options.cursor } : {}), ...(options.since !== undefined ? { modified: `>${chinaTime(options.since)}` } : {}), ...(options.title ? { [kind === 'story' ? 'name' : 'title']: options.title } : {}) }
      const data = await request(credentials, path(kind), query)
      if (!Array.isArray(data) || data.length > 100) throw bad()
      const rows = data.map(value => normalize(value, kind, projectId))
      let previous = options.cursor
      for (const row of rows) { if (previous && compare(row.id, previous) <= 0) throw bad(); previous = row.id }
      return { items: rows.filter(item => (options.since === undefined || item.modifiedAt >= options.since) && (options.title === undefined || item.title === options.title)), nextCursor: rows.length === 100 ? rows.at(-1)?.id : undefined }
    },
    async get(credentials: TapdCredentials, projectId: string, kind: TapdKind, id: string) {
      const data = await request(credentials, path(kind), { workspace_id: requireProjectId(projectId), id: requireWorkId(id), limit: '2' })
      if (!Array.isArray(data) || data.length > 1) throw bad()
      if (!data.length) return undefined
      const item = normalize(data[0], kind, projectId); if (item.id !== id) throw bad(); return item
    },
    async statuses(credentials: TapdCredentials, projectId: string, kind: TapdKind) {
      path(kind)
      const data = obj(await request(credentials, '/workflows/status_map', { workspace_id: requireProjectId(projectId), system: kind }))
      if (!data || Object.keys(data).length > 1000 || Object.entries(data).some(([key, value]) => !key || key.length > 512 || typeof value !== 'string' || value.length > 512)) throw bad()
      return data as Record<string, string>
    },
    async write(credentials: TapdCredentials, projectId: string, kind: TapdKind, values: { id?: string; title?: string; description?: string; status?: string }) {
      requireProjectId(projectId); if (values.id !== undefined) requireWorkId(values.id)
      if ((!values.id && !values.title) || (values.title !== undefined && (typeof values.title !== 'string' || !values.title || values.title.length > 2048)) || (values.description !== undefined && (typeof values.description !== 'string' || values.description.length > 512_000)) || (values.status !== undefined && (typeof values.status !== 'string' || !values.status || values.status.length > 512))) throw new TapdApiError(400, 'TAPD 内容无效。')
      const body = { workspace_id: projectId, ...(values.title !== undefined ? { [kind === 'story' ? 'name' : 'title']: values.title } : {}), ...(values.description !== undefined ? { description: values.description } : {}), ...(values.id ? { id: values.id } : {}), ...(values.status ? { status: values.status } : {}) }
      const item = normalize(await request(credentials, path(kind), {}, body), kind, projectId)
      if (values.id && item.id !== values.id) throw bad()
      return item
    },
  }
}
export type TapdApi = ReturnType<typeof createTapdApi>
