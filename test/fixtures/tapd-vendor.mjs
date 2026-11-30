import assert from 'node:assert/strict'
export const tapdCompanyId = '20003261'
export const tapdProjectId = '10158231'
export const tapdPersonalToken = 'fixture-personal-token'
export const tapdCredentials = { username: 'fixture-user', password: 'fixture-password' }
export const tapdTime = (offset = 0) => new Date(Date.now() + 8 * 3600_000 + offset).toISOString().slice(0, 19).replace('T', ' ')
export function tapdItem(kind, id, overrides = {}) {
  const item = { id: String(id), workspace_id: tapdProjectId, [kind === 'story' ? 'name' : 'title']: `Item ${id}`, description: 'fixture description', status: kind === 'story' ? 'planning' : 'new', created: '2025-01-01 12:00:00', modified: '2025-01-02 12:00:00', priority: 'high', ...(kind === 'story' ? { secret_root_id: '0' } : {}), ...overrides }
  return { [kind === 'story' ? 'Story' : 'Bug']: item }
}
export function createTapdVendor() {
  const records = [], stories = [], bugs = [], projects = [{ Workspace: { id: tapdProjectId, name: 'Fixture Project', status: 'normal', category: 'project' } }]
  const statuses = { story: { planning: '规划中', progressing: '实现中', resolved: '已实现' }, bug: { new: '新建', in_progress: '处理中', closed: '已关闭' } }
  let next = 1010104801000000000n, failure, interruptCreate = false
  const send = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
  async function fetch(target, init) {
    const url = new URL(target); assert.equal(url.origin, 'https://api.tapd.cn'); assert.equal(init.redirect, 'error')
    const authorization = init.headers.Authorization
    const credentials = authorization.startsWith('Basic ') ? Buffer.from(authorization.slice(6), 'base64').toString('utf8') : authorization
    const query = Object.fromEntries(url.searchParams), body = init.body ? Object.fromEntries(init.body) : undefined
    records.push({ path: url.pathname, method: init.method, query, body, credentials })
    if (failure) { const f = failure; failure = undefined; return send(f, { status: 0, info: 'fixture failure' }) }
    if (credentials !== `${tapdCredentials.username}:${tapdCredentials.password}` && credentials !== `Bearer ${tapdPersonalToken}`) return send(401, { status: 0 })
    if (url.pathname === '/workspaces/projects' || url.pathname === '/workspaces/user_participant_projects') return send(200, { status: 1, data: projects })
    if (url.pathname === '/workflows/status_map') return send(200, { status: 1, data: statuses[query.system] })
    const kind = url.pathname === '/stories' ? 'story' : url.pathname === '/bugs' ? 'bug' : undefined
    if (!kind) return send(404, {})
    const rows = kind === 'story' ? stories : bugs, key = kind === 'story' ? 'Story' : 'Bug'
    if (body) {
      let row = body.id && rows.find(value => value[key].id === body.id)
      if (body.id && !row) return send(404, { status: 0 })
      if (!row) { row = tapdItem(kind, String(++next), { created: tapdTime() }); rows.push(row) }
      Object.assign(row[key], body, { modified: tapdTime() })
      if (!body.id && interruptCreate) { interruptCreate = false; return send(503, { status: 0 }) }
      return send(200, { status: 1, data: row })
    }
    const filtered = rows.filter(row => row[key].workspace_id === query.workspace_id && (!query.id || row[key].id === query.id) && (!query.cursor || BigInt(row[key].id) > BigInt(query.cursor)) && (!query.modified || row[key].modified > query.modified.slice(1)) && (!query.name || row[key].name.includes(query.name)) && (!query.title || row[key].title.includes(query.title))).sort((a, b) => BigInt(a[key].id) < BigInt(b[key].id) ? -1 : 1).slice(0, Number(query.limit || 30))
    return send(200, { status: 1, data: filtered })
  }
  return { fetch, records, stories, bugs, projects, statuses, failNext: status => { failure = status }, interruptNextCreate: () => { interruptCreate = true } }
}
