import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
export const azureOrganization = 'fixture-org'
export const projectId = '11111111-1111-4111-8111-111111111111'
export const publicProjectId = '22222222-2222-4222-8222-222222222222'
export const repositoryId = '33333333-3333-4333-8333-333333333333'
export const publicRepositoryId = '44444444-4444-4444-8444-444444444444'
export const memberId = '55555555-5555-4555-8555-555555555555'
export const azureTokenKey = Buffer.alloc(32, 184).toString('base64')
export const azureEnv = { CREWMESH_AZURE_TENANT_ID: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', CREWMESH_AZURE_CLIENT_ID: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', CREWMESH_AZURE_CLIENT_SECRET: 'fixture-client-secret' }
export const azureIdentity = { id: memberId, displayName: 'Azure Member' }
export function workItem(id, extra = {}) { return { id, rev: 1, fields: { 'System.TeamProject': 'Private Project', 'System.WorkItemType': 'Issue', 'System.Title': `Azure issue ${id}`, 'System.Description': '<p>Remote description</p>', 'System.State': 'New', 'System.ChangedDate': new Date().toISOString(), 'System.CreatedBy': azureIdentity, ...extra } } }
export function createAzureVendor() {
  const projects = new Map([[projectId, { id: projectId, name: 'Private Project', visibility: 'private' }], [publicProjectId, { id: publicProjectId, name: 'Public Project', visibility: 'public' }]])
  const repositories = new Map([[repositoryId, { id: repositoryId, name: 'private-repo', project: { id: projectId } }], [publicRepositoryId, { id: publicRepositoryId, name: 'public-repo', project: { id: publicProjectId } }]])
  const hooks = new Map(), items = new Map(), pulls = new Map(), pushes = new Map(), threads = new Map(), records = []
  let nextItem = 200, nextThread = 100, interrupted = false
  const response = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
  async function fetch(target, init) {
    const url = new URL(target); assert.equal(init.redirect, 'error')
    if (url.origin === 'https://login.microsoftonline.com') {
      const form = Object.fromEntries(init.body); records.push({ host: 'entra', path: url.pathname, form })
      if (form.client_secret !== azureEnv.CREWMESH_AZURE_CLIENT_SECRET) return response(401, {})
      return response(200, { access_token: form.grant_type === 'client_credentials' ? 'app-access-token' : 'personal-access-token', refresh_token: 'personal-refresh-token', expires_in: 3600 })
    }
    assert.equal(url.origin, 'https://dev.azure.com'); assert.equal(url.searchParams.get('api-version'), '7.1')
    const parts = url.pathname.split('/').filter(Boolean); assert.equal(parts.shift(), azureOrganization)
    const token = init.headers.Authorization?.replace('Bearer ', ''), body = init.body ? JSON.parse(init.body) : undefined
    records.push({ host: 'devops', path: '/' + parts.join('/'), method: init.method, token, body, query: Object.fromEntries(url.searchParams) })
    if (!['app-access-token', 'personal-access-token'].includes(token)) return response(401, {})
    if (parts.join('/') === '_apis/connectionData') return response(200, { authenticatedUser: { id: memberId, providerDisplayName: 'Azure Member' } })
    if (parts.join('/') === '_apis/projects') return response(200, { count: projects.size, value: [...projects.values()] })
    if (parts[0] === '_apis' && parts[1] === 'projects') return projects.has(parts[2]) ? response(200, projects.get(parts[2])) : response(404)
    if (parts[0] === '_apis' && parts[1] === 'hooks') { if (init.method === 'POST') { const hook = { ...body, id: randomUUID() }; hooks.set(hook.id, hook); return response(200, hook) }; if (init.method === 'DELETE') { hooks.delete(parts[3]); return response(204) } }
    const project = projects.get(parts[0]); if (!project) return response(404)
    const path = parts.slice(1).join('/')
    if (path === '_apis/git/repositories') return response(200, { value: [...repositories.values()].filter(r => r.project.id === project.id) })
    if (path === '_apis/wit/workitemtypes') return response(200, { value: [{ name: 'Issue' }, { name: 'Task' }] })
    if (path.startsWith('_apis/wit/workitemtypes/') && path.endsWith('/states')) return response(200, { value: [{ name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' }, { name: 'Closed', category: 'Completed' }] })
    if (path === '_apis/wit/wiql') { const threshold = Number(/\[System.Id\] > (\d+)/.exec(body.query)?.[1] ?? 0), tag = /CONTAINS '([^']+)'/.exec(body.query)?.[1]; const filtered = [...items.values()].filter(item => item.fields['System.TeamProject'] === project.name && item.id > threshold && (!tag || (item.fields['System.Tags'] ?? '').includes(tag))).sort((a, b) => a.id - b.id).slice(0, 100); return response(200, { workItems: filtered.map(item => ({ id: item.id })) }) }
    if (path === '_apis/wit/workitemsbatch') return response(200, { value: body.ids.flatMap(id => items.get(id) ?? []) })
    const work = /^_apis\/wit\/workitems\/(.+)$/.exec(path)
    if (work) {
      if (init.method === 'POST') { const fields = Object.fromEntries(body.filter(x => x.op === 'add').map(x => [x.path.slice('/fields/'.length), x.value])); const item = workItem(nextItem++, { ...fields, 'System.TeamProject': project.name, 'System.WorkItemType': decodeURIComponent(work[1].slice(1)) }); items.set(item.id, item); if (interrupted) { interrupted = false; return response(503, {}) }; return response(200, item) }
      const item = items.get(Number(work[1])); if (!item) return response(404)
      if (init.method === 'PATCH') { if (body[0].value !== item.rev) return response(409, {}); for (const operation of body.slice(1)) item.fields[operation.path.slice('/fields/'.length)] = operation.value; item.rev++; item.fields['System.ChangedDate'] = new Date(Date.now() + 1000).toISOString() }
      return response(200, item)
    }
    const git = /^_apis\/git\/repositories\/([^/]+)\/(.+)$/.exec(path); if (!git || !repositories.has(git[1])) return response(404)
    const rid = git[1], suffix = git[2], pr = /^pullrequests\/(\d+)$/i.exec(suffix), push = /^pushes\/(\d+)$/i.exec(suffix), thread = /^pullRequests\/(\d+)\/threads$/i.exec(suffix)
    if (pr) return pulls.has(`${rid}/${pr[1]}`) ? response(200, pulls.get(`${rid}/${pr[1]}`)) : response(404)
    if (push) return pushes.has(`${rid}/${push[1]}`) ? response(200, pushes.get(`${rid}/${push[1]}`)) : response(404)
    if (thread) { const key = `${rid}/${thread[1]}`, values = threads.get(key) ?? []; threads.set(key, values); if (init.method === 'GET') return response(200, { value: values }); const created = { id: nextThread++, comments: body.comments.map((c, i) => ({ ...c, id: i + 1, author: azureIdentity })), isDeleted: false }; values.push(created); return response(200, created) }
    return response(404)
  }
  return { fetch, records, projects, repositories, hooks, items, pulls, pushes, threads, interruptNextCreate: () => { interrupted = true } }
}
