import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'

test('GitHub links match exact task keys within the authorized repository and spaces', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-github-links-'))
  const file = join(directory, 'workspace.json')
  const store = new TeamStore(file)
  const account = (name) => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'fixture-password-only' })
  const { token } = await account('Owner')
  const { organizationId, spaces: [space] } = store.snapshot(token, null)
  const command = input => store.command(token, organizationId, input)
  const otherSpace = command({ type: 'space.create', name: 'Restricted', key: 'SEC', description: '', visibility: 'private' }).id
  const main = command({ type: 'task.create', spaceId: space.id, input: { title: 'Build the fixture', description: '' } }).id
  const outOfScope = command({ type: 'task.create', spaceId: otherSpace, input: { title: 'Outside scope', description: '' } }).id
  const tasks = () => store.snapshot(token, organizationId).project.tasks
  const task = id => tasks().find(item => item.id === id)
  const mainKey = task(main).key
  const outsideKey = task(outOfScope).key
  const settings = { type: 'githubTasks.configure', organization: 'Fixture-Org', repositories: ['Fixture-Org/Project'], spaceIds: [space.id],
    linkPullRequests: true, linkCommits: false, branchFormat: 'feature/identifier' }
  assert.throws(() => command({ ...settings, repositories: ['unrelated/repo'] }), /完整仓库名/)
  assert.throws(() => command({ ...settings, spaceIds: ['unrelated-space'] }), /有效任务空间/)
  assert.throws(() => command({ type: 'githubTasks.rotateWebhook' }), /先保存/)
  command(settings)
  const hook = command({ type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  const member = await account('Member')
  const { code } = command({ type: 'organization.invite', spaces: [space.id], role: 'member' })
  store.command(member.token, null, { type: 'organization.join', code })
  assert.deepEqual(store.snapshot(member.token, organizationId).githubTasks.repositories, [])
  assert.equal(store.snapshot(member.token, organizationId).githubTasks.branchFormat, 'feature/identifier')
  assert.throws(() => store.command(member.token, organizationId, settings), /管理员/)

  const server = createTeamServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })
  async function deliver(kind, payload, webhook = hook) {
    const body = JSON.stringify(payload)
    return fetch(`http://127.0.0.1:${server.address().port}/api/webhooks/github/${webhook.id}`, {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-github-event': kind,
        'x-hub-signature-256': `sha256=${createHmac('sha256', webhook.secret).update(body).digest('hex')}` },
    })
  }
  const linked = async (...input) => (await (await deliver(...input)).json()).linked
  const pr = (number, options = {}) => ({
    action: options.merged ? 'closed' : 'opened', repository: { full_name: options.repo ?? 'Fixture-Org/Project' },
    pull_request: { number, title: options.title ?? 'Build fixture', body: options.body ?? null,
      state: options.merged ? 'closed' : 'open', merged: options.merged ?? false, draft: false,
      head: { ref: options.branch ?? 'feature/update' }, updated_at: options.timestamp ?? '2026-01-01T00:00:00Z' },
  })
  assert.equal(await linked('ping', {}), 0)
  const adminView = store.snapshot(token, organizationId)
  assert.ok(adminView.githubTasks.lastDeliveryAt)
  assert.ok(!JSON.stringify(adminView).includes(hook.secret))
  assert.equal(await linked('pull_request', pr(1, { branch: `feature/${mainKey}`, repo: 'unrelated/other' })), 0)
  assert.equal(await linked('pull_request', pr(1, { title: `ZZ${mainKey} and ${mainKey}0 and ${mainKey}a` })), 0)
  const opened = pr(42, { branch: `feature/${mainKey.toLowerCase()}-fixture`, body: `Fixes ${outsideKey}` })
  assert.equal(await linked('pull_request', opened), 1)
  assert.equal(await linked('pull_request', opened), 0)
  const merged = pr(42, { merged: true, title: 'Updated after merge', timestamp: '2026-01-02T00:00:00Z' })
  assert.equal(await linked('pull_request', merged), 1)
  assert.equal(await linked('pull_request', opened), 0)
  assert.equal(task(main).githubLinks.length, 1)
  assert.equal(task(main).githubLinks[0].state, 'merged')
  assert.equal(task(main).githubLinks[0].url, 'https://github.com/fixture-org/project/pull/42')
  assert.equal(task(outOfScope).githubLinks, undefined)

  const sha = '1'.repeat(40)
  const push = { repository: { full_name: 'Fixture-Org/Project' }, commits: [{ id: sha, message: `Part of ${mainKey}` }] }
  assert.equal(await linked('push', push), 0)
  command({ ...settings, linkCommits: true })
  assert.equal(await linked('push', push), 1)
  assert.equal(await linked('push', push), 0)
  const afterRestart = new TeamStore(file).snapshot(token, organizationId)
  assert.equal(afterRestart.project.tasks.find(item => item.id === main).githubLinks.length, 2)
  assert.equal(afterRestart.githubTasks.webhookId, hook.id)

  const rotated = command({ type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  assert.equal(rotated.id, hook.id)
  assert.notEqual(rotated.secret, hook.secret)
  assert.equal((await deliver('ping', {})).status, 401)
  assert.equal((await deliver('ping', {}, rotated)).status, 200)
  command({ ...settings, spaceIds: [otherSpace] })
  assert.equal((await deliver('ping', {}, rotated)).status, 401)
  assert.equal(store.snapshot(token, organizationId).githubTasks.webhookId, undefined)
  command({ type: 'task.moveSpace', id: main, spaceId: otherSpace })
  assert.equal(task(main).githubLinks, undefined)
  command({ type: 'githubTasks.disconnect' })
  const disconnected = store.snapshot(token, organizationId).githubTasks
  assert.equal(disconnected.branchFormat, 'feature/identifier')
  assert.equal(disconnected.organization, undefined)
  assert.deepEqual(disconnected.repositories, [])
})
