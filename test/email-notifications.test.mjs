import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { createNotificationEmailSender } from '../out/team-server/team/email.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-email-notifications-'))
  const file = join(root, 'workspace.json')
  const messages = []
  let reply = () => Response.json({ id: 'email-fixture' })
  const sender = createNotificationEmailSender({
    apiKey: 'fixture', from: 'CrewMesh <notice@example.test>',
    fetch: async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails')
      const message = { ...JSON.parse(options.body), key: options.headers['Idempotency-Key'] }
      messages.push(message)
      return reply(message)
    },
  })
  const open = (configured = true) => new TeamStore(file, ...Array(8).fill(undefined), false, configured ? sender : undefined)
  const store = open()
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-email-notifications-/)
    await rm(root, { recursive: true, force: true })
  })
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-email-notification-test' })
  const owner = await register('owner')
  const member = await register('member')
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.snapshot(owner.token, org).spaces[0].id
  const ownerCommand = command => store.command(owner.token, org, command)
  const memberCommand = command => store.command(member.token, org, command)
  const invitation = ownerCommand({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  memberCommand({ type: 'organization.join', code: invitation.code })
  const email = (command, token = member.token) => store.emailNotificationCommand(token, command)
  const getCode = () => messages.at(-1).text.match(/\b\d{6}\b/)[0]
  return { file, open, store, messages, owner, member, org, space, email, ownerCommand, memberCommand, getCode, respond: handler => { reply = handler } }
}

test('email subscription verifies the signed-in address over HTTP and allows a bounded test send', async t => {
  const f = await fixture(t)
  const server = await listenForTestHttp(createTeamServer(f.store))
  t.after(() => new Promise(done => server.close(done)))
  const post = async (input, token = f.member.token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/workspace`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'command', organizationId: f.org, input }),
    })
    return { status: response.status, ...await response.json() }
  }
  assert.equal((await post({ type: 'notification.email.requestCode' }, '')).status, 401)
  assert.equal((await post({ type: 'notification.email.save', categories: ['assign'] })).status, 400)
  assert.equal((await post({ type: 'notification.email.test' })).status, 400)
  assert.equal(f.messages.length, 0)
  assert.equal(f.open(false).snapshot(f.member.token, f.org).emailNotifications.available, false)
  assert.equal((await post({ type: 'notification.email.requestCode', address: 'other@example.test' })).result.delivery, 'accepted')
  assert.deepEqual(f.messages[0].to, [f.member.account.email])
  const code = f.getCode()
  assert.equal((await post({ type: 'notification.email.requestCode' })).status, 400)
  assert.equal((await post({ type: 'notification.email.verify', code }, f.owner.token)).status, 400)
  assert.equal((await post({ type: 'notification.email.verify', code: code === '000000' ? '000001' : '000000' })).status, 400)
  const pending = f.store.snapshot(f.member.token, f.org).emailNotifications
  assert.ok(pending.codeExpiresAt > Date.now())
  assert.equal(pending.verifiedAt, undefined)
  assert.equal(pending.challenge, undefined)
  const disk = JSON.parse(await readFile(f.file, 'utf8')).emailNotifications[f.member.account.id]
  assert.equal(Object.keys(disk.challenge).includes('code'), false)
  assert.match(disk.challenge.hash, /^[a-f0-9]{64}$/)
  assert.equal(disk.challenge.attempts, 4)
  assert.equal((await post({ type: 'notification.email.verify', code })).status, 200)
  assert.equal((await post({ type: 'notification.email.verify', code })).status, 400)
  assert.deepEqual(f.store.snapshot(f.member.token, f.org).emailNotifications.categories, [])
  assert.equal((await post({ type: 'notification.email.save', categories: ['other'] })).status, 400)
  assert.equal((await post({ type: 'notification.email.save', categories: ['assign'] })).status, 200)
  assert.equal((await post({ type: 'notification.email.test' })).result.delivery, 'accepted')
  assert.equal((await post({ type: 'notification.email.test' })).status, 400)
  assert.equal(f.messages.length, 2)
  assert.match(f.messages[1].key, /^notification-test\/[-\da-f]+$/)
  assert.deepEqual(f.open().snapshot(f.member.token, f.org).emailNotifications.categories, ['assign'])
  assert.equal((await post({ type: 'notification.email.save', categories: [] })).status, 200)
  assert.deepEqual(f.store.snapshot(f.member.token, f.org).emailNotifications.categories, [])
})

test('background digest selects new accessible events, retries idempotently and survives restart', async t => {
  const f = await fixture(t)
  await f.email({ type: 'notification.email.requestCode' })
  await f.email({ type: 'notification.email.verify', code: f.getCode() })
  const assignedTask = title => f.ownerCommand({ type: 'task.create', spaceId: f.space, input: {
    title, description: '', status: 'todo', assignee: { kind: 'member', id: f.member.account.id },
  }}).id
  const baseline = assignedTask('private baseline title')
  await f.email({ type: 'notification.email.save', categories: ['assign'] })
  const now = Date.now()
  await f.store.processEmailNotifications(now)
  assert.equal(f.messages.length, 1)

  const dismissed = assignedTask('dismissed private title')
  f.memberCommand({ type: 'inbox.set', state: 'cleared', ids: [`assignment:${dismissed}`] })
  f.ownerCommand({ type: 'inbox.forward', resource: { kind: 'task', id: baseline }, recipients: [f.member.account.id], note: '' })
  assignedTask('secret task title')
  let attempts = 0
  f.respond(() => ++attempts === 1 ? new Response('', { status: 503 }) : Response.json({ id: 'retry-fixture' }))
  await Promise.all([f.store.processEmailNotifications(now + 31_000), f.store.processEmailNotifications(now + 31_000)])
  assert.equal(f.messages.length, 3)
  assert.deepEqual(f.messages[1], f.messages[2])
  assert.match(f.messages[2].key, /^notification-digest\//)
  assert.deepEqual(f.messages[2].to, [f.member.account.email])
  assert.match(f.messages[2].text, /任务指派：1/)
  assert.doesNotMatch(f.messages[2].text, /转发|private|secret task title/)
  const reopened = f.open()
  await reopened.processEmailNotifications(now + 62_000)
  assert.equal(f.messages.length, 3)
  assert.equal(reopened.snapshot(f.member.token, f.org).emailNotifications.lastDigest.state, 'accepted')
  await reopened.emailNotificationCommand(f.member.token, { type: 'notification.email.save', categories: ['assign', 'forward'] })
  await reopened.processEmailNotifications(now + 93_000)
  assert.equal(f.messages.length, 3)
  reopened.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space, input: {
    title: 'no longer visible after scope changes', description: '', status: 'todo', assignee: { kind: 'member', id: f.member.account.id },
  } })
  reopened.command(f.owner.token, f.org, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  await reopened.processEmailNotifications(now + 124_000)
  assert.equal(f.messages.length, 3)
})
