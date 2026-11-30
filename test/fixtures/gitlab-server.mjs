import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { listenForTestHttp } from './loopback-http.mjs'

export const fixtureInstance = 'https://gitlab.fixture.test/company'
export const fixtureTeamUrl = 'https://crewmesh.fixture.test'
export const fixtureOrgToken = 'fixture-organization-token'
export const fixtureMemberToken = 'fixture-member-token'
export const fixtureTokenKey = Buffer.alloc(32, 191).toString('base64')
export const fixturePublic = 'workspace/public-code'
export const fixturePrivate = 'workspace/internal/private-code'
export const orgUser = { id: 501, username: 'crewmesh-service' }
export const memberUser = { id: 502, username: 'gitlab-personal' }
const foreignUser = { id: 503, username: 'external-contributor' }

export function issueFixture(iid, title, overrides = {}) {
  return { iid, title, description: 'Project description', state: 'opened', updated_at: new Date().toISOString(), confidential: false,
    author: memberUser, author_id: memberUser.id, assignees: [memberUser], ...overrides }
}
export function noteFixture(id, body, overrides = {}) {
  const now = new Date().toISOString()
  return { id, body, note: body, created_at: now, updated_at: now, noteable_type: 'Issue', author: foreignUser, system: false, internal: false, ...overrides }
}

export async function startGitLabFixture() {
  const records = []
  const repositories = [
    { id: 71, path_with_namespace: fixturePrivate, visibility: 'private' },
    { id: 72, path_with_namespace: fixturePublic, visibility: 'public' },
  ]
  const projects = new Map(repositories.map(project => [project.id, { ...project, issues: [], notes: new Map(), hooks: new Map() }]))
  let nextNote = 701, nextHook = 3101, nextIssue = 1501, interrupted = false
  const server = await listenForTestHttp(createServer(async (request, response) => {
    function send(status, value, headers = {}) {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      response.end(value === undefined ? undefined : JSON.stringify(value))
    }
    try {
      const url = new URL(request.url, 'http://localhost')
      const endpoint = url.pathname.split('/api/v4')[1]
      const body = ['POST', 'PUT'].includes(request.method) ? JSON.parse(Buffer.concat(await Array.fromAsync(request)).toString()) : undefined
      const token = request.headers['private-token']
      const user = token === fixtureOrgToken ? orgUser : token === fixtureMemberToken ? memberUser : undefined
      const fixtureOrigin = request.headers['x-fixture-origin']
      records.push({ endpoint, origin: fixtureOrigin, method: request.method, user: user?.id, body, search: Object.fromEntries(url.searchParams) })
      if (!user) { send(401, { error: 'fixture – bad auth' }); return }
      if (endpoint === '/user') { send(200, user); return }
      if (endpoint === '/personal_access_tokens/self') { send(200, { active: true, scopes: ['api'], expires_at: '2030-01-01' }); return }
      const parts = endpoint?.split('/').slice(2)
      if (!endpoint?.startsWith('/projects/') || !parts?.length) { send(404); return }
      const requested = decodeURIComponent(parts[0])
      const project = projects.get(Number(requested)) ?? [...projects.values()].find(item => item.path_with_namespace === requested)
      if (!project) { send(404); return }
      const { id, path_with_namespace, visibility } = project
      if (!parts[1]) { send(200, { id, path_with_namespace, visibility }); return }
      const [, resource, objectId, action, nestedId] = parts
      if (resource === 'hooks') {
        if (user.id !== orgUser.id) { send(403); return }
        if (request.method === 'GET') { send(200, [...project.hooks.values()]); return }
        if (request.method === 'DELETE') { send(project.hooks.delete(Number(objectId)) ? 204 : 404); return }
        const hook = { ...body, id: objectId ? Number(objectId) : nextHook++, project_id: id }
        project.hooks.set(hook.id, hook)
        send(objectId ? 200 : 201, hook); return
      }
      if (resource === 'issues' && !objectId && request.method === 'GET') {
        const term = url.searchParams.get('search')
        const values = project.issues.filter(issue => !term || issue.description.includes(term))
        const cursor = Number(url.searchParams.get('page')) || 1
        const length = term ? 40 : 2
        send(200, values.slice((cursor - 1) * length, cursor * length), cursor * length < values.length ? { 'X-Next-Page': cursor + 1 } : {})
        return
      }
      if (resource === 'issues' && !objectId && request.method === 'POST') {
        const created = issueFixture(nextIssue++, body.title, { description: body.description, author: user, author_id: user.id,
          assignees: (body.assignee_ids ?? []).map(id => [orgUser, memberUser, foreignUser].find(item => item.id === id) ?? { id, username: `member-${id}` }) })
        project.issues.push(created)
        if (interrupted) { interrupted = false; send(503, { error: 'interrupted after commit' }); return }
        send(201, created); return
      }
      const issue = project.issues.find(item => item.iid === Number(objectId))
      if (resource === 'issues' && !issue) { send(404); return }
      if (issue && !action) {
        if (request.method === 'PUT') {
          Object.assign(issue, { ...body, state: body.state_event === 'close' ? 'closed' : body.state_event === 'reopen' ? 'opened' : issue.state, updated_at: new Date().toISOString(),
            assignees: body.assignee_ids?.map(id => [orgUser, memberUser, foreignUser].find(item => item.id === id) ?? { id, username: `member-${id}` }) ?? issue.assignees })
        }
        send(200, issue); return
      }
      if ((resource === 'issues' || resource === 'merge_requests') && action === 'notes') {
        const key = `${resource}/${objectId}`
        const notes = project.notes.get(key) ?? []
        project.notes.set(key, notes)
        if (request.method === 'GET') { send(200, [...notes]); return }
        if (request.method === 'POST') {
          const note = noteFixture(nextNote++, body.body, { author: user })
          notes.push(note)
          send(201, note); return
        }
        const note = notes.find(item => item.id === Number(nestedId))
        if (!note) { send(404); return }
        if (user.id !== note.author.id) { send(403); return }
        if (request.method === 'DELETE') { notes.splice(notes.indexOf(note), 1); send(204); return }
        if (request.method === 'PUT') { Object.assign(note, { body: body.body, updated_at: new Date().toISOString() }); send(200, note); return }
      }
      send(404)
    } catch { if (!response.headersSent) send(500, { error: 'fixture server error' }); else response.end() }
  }))

  const proxyFetch = (target, init) => {
    const targetUrl = new URL(target)
    assert.ok([fixtureInstance, 'https://jihulab.com'].some(instance => target.startsWith(instance + '/api/v4/')))
    assert.equal(init.redirect, 'error')
    return fetch(`http://127.0.0.1:${server.address().port}${targetUrl.pathname}${targetUrl.search}`, {
      ...init, headers: { ...init.headers, 'X-Fixture-Origin': targetUrl.origin },
    })
  }
  return { projects, records, fetch: proxyFetch, interruptNextCreation: () => { interrupted = true }, close: () => new Promise(done => server.close(done)) }
}
