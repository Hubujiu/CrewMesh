import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-github-sync-'))
  const file = join(directory, 'workspace.json')
  const calls = []
  let isPrivate = true
  const app = {
    setup: () => ({ configured: true }),
    check: async (...args) => { calls.push(['check', ...args]); return { private: isPrivate } },
    issues: async (...args) => { calls.push(['issues', ...args]); return options.history?.(args[2]) ?? { items: [], hasNext: false } },
    createIssue: async (...args) => { calls.push(['create', ...args]); return { number: 91, title: args[2].title, body: args[2].body, state: 'open', updatedAt: Date.now() } },
    updateIssue: async (...args) => { calls.push(['update', ...args]); return { number: args[2], title: args[3].title ?? 'Updated', body: args[3].body ?? '', state: args[3].state ?? 'open', updatedAt: Date.now() } },
    ensureBacklink: async (...args) => { calls.push(['backlink', ...args]) },
  }
  const store = new TeamStore(file, undefined, { app, publicUrl: 'https://tasks.example.test' })
  const { token } = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'fixture-password-only' })
  const { organizationId, spaces: [space] } = store.snapshot(token, null)
  const command = input => store.command(token, organizationId, input)
  command({ type: 'githubTasks.configure', organization: 'acme', repositories: ['acme/repo'], spaceIds: [space.id], linkPullRequests: true, linkCommits: false, branchFormat: 'identifier' })
  const server = createTeamServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`
  const postCommand = input => fetch(`${base}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ method: 'command', organizationId, input }) })
  assert.equal((await postCommand({ type: 'githubTasks.verifyApp', repository: 'acme/repo' })).status, 200)
  command({ type: 'githubTasks.saveIssueRule', repository: 'acme/repo', spaceId: space.id, enabled: true, exportTasks: true, includePublic: false, importHistory: !!options.history })
  const hook = command({ type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  const deliver = async (kind, payload) => {
    const body = JSON.stringify(payload)
    const response = await fetch(`${base}/api/webhooks/github/${hook.id}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': kind, 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}` } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const tasks = () => store.snapshot(token, organizationId).project.tasks
  return { app, calls, command, deliver, file, organizationId, postCommand, setPrivate: value => { isPrivate = value }, space, store, tasks, token }
}
const payload = (action, number, title, state = 'open', updated = Date.now(), repo = 'acme/repo') => ({
  action, repository: { full_name: repo, private: true }, issue: { number, title, body: 'Issue details', state, updated_at: new Date(updated).toISOString() },
})

test('GitHub delivery does not recreate or resurrect a trashed issue task', async t => {
  const f=await fixture(t),now=Date.now()+2000
  await f.deliver('issues',payload('opened',7,'Original','open',now))
  const task=f.tasks()[0]
  f.command({type:'task.delete',id:task.id,ifUpdatedAt:task.updatedAt})
  await f.deliver('issues',payload('edited',7,'Changed','open',now+1000))
  await f.deliver('issues',payload('edited',7,'Changed','open',now+1000))
  assert.equal(f.tasks().length,0)
  const trash=f.store.snapshot(f.token,f.organizationId).trashedTasks
  assert.equal(trash.filter(item=>item.id===task.id).length,1)
  f.command({type:'task.restoreDeleted',id:task.id,ifUpdatedAt:trash.find(item=>item.id===task.id).updatedAt})
  assert.equal(f.tasks().length,1);assert.equal(f.tasks()[0].id,task.id)
})
