import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-webhook-'))
  const file = join(directory, 'workspace.json')
  const store = new TeamStore(file)
  const { token } = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'fixture-password-only' })
  const { organizationId, spaces: [space] } = store.snapshot(token, null)
  const command = input => store.command(token, organizationId, input)
  command({ type: 'project.triageSettings', spaceId: space.id, enabled: true })
  const server = createTeamServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${server.address().port}`
  return { base, command, file, store, token, organizationId, space }
}

const currentSeconds = () => String(Math.floor(Date.now() / 1000))

function genericHeaders(secret, delivery, body, timestamp = currentSeconds()) {
  return {
    'Content-Type': 'application/json',
    'X-CrewMesh-Timestamp': timestamp,
    'X-CrewMesh-Delivery': delivery,
    'X-CrewMesh-Signature': 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${delivery}.${body}`).digest('hex'),
  }
}

test('signed task intake verifies raw bytes, deduplicates, rotates and respects space authorization', async t => {
  const { base, command, file, space, store, token, organizationId } = await fixture(t)
  const { taskWebhook } = command({ type: 'webhook.rotate', spaceId: space.id })
  const endpoint = `${base}/webhooks/task/${taskWebhook.id}`
  const headersFor = (...args) => genericHeaders(taskWebhook.secret, ...args)
  const payload = JSON.stringify({ title: 'Review this request', description: '来自签名 Webhook' })
  const validHeaders = headersFor('delivery-1', payload)
  const send = (headers, body = payload) => fetch(endpoint, { method: 'POST', headers, body })
  assert.equal(store.snapshot(token, organizationId).taskWebhooks[0].secret, undefined)
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'limited@example.test', password: 'fixture-password-only' })
  const invitation = command({ type: 'organization.invite', spaces: [space.id], role: 'member' })
  store.command(member.token, null, { type: 'organization.join', code: invitation.code })
  assert.deepEqual(store.snapshot(member.token, organizationId).taskWebhooks, [])
  assert.throws(() => store.command(member.token, organizationId, { type: 'webhook.rotate', spaceId: space.id }))
  assert.equal((await send(validHeaders, payload + ' ')).status, 401)
  assert.equal((await send({ ...validHeaders, 'X-CrewMesh-Delivery': 'tampered' })).status, 401)
  assert.equal((await send(headersFor('old-delivery', payload, String(Number(currentSeconds()) - 301)))).status, 401)
  assert.equal((await send(headersFor('bad-json', 'null'), 'null')).status, 400)
  const oversized = JSON.stringify({ title: 'Too big', description: 'a'.repeat(26000) })
  assert.equal((await send(headersFor('oversized', oversized), oversized)).status, 413)
  assert.equal((await send(validHeaders)).status, 201)
  assert.deepEqual(await (await send(validHeaders)).json(), { accepted: false, duplicate: true })
  const [task] = new TeamStore(file).snapshot(token, organizationId).project.tasks
  assert.equal(task.title, 'Review this request')
  assert.equal(task.status, 'triage')
  assert.equal(task.external.provider, 'crewmesh-webhook')
  const rotated = command({ type: 'webhook.rotate', spaceId: space.id }).taskWebhook
  assert.equal(rotated.id, taskWebhook.id)
  assert.notEqual(rotated.secret, taskWebhook.secret)
  assert.equal((await send(validHeaders)).status, 401)
  const nextHeaders = genericHeaders(rotated.secret, 'delivery-2', payload)
  command({ type: 'project.triageSettings', spaceId: space.id, enabled: false })
  assert.equal((await send(nextHeaders)).status, 409)
  command({ type: 'project.triageSettings', spaceId: space.id, enabled: true })
  command({ type: 'webhook.disable', spaceId: space.id })
  assert.equal((await send(nextHeaders)).status, 401)
  assert.equal(store.snapshot(token, organizationId).project.tasks.length, 1)
})

test('Slack HTTP intake verifies the challenge and accepts only matching human messages once', async t => {
  const { base, command, space, store, token, organizationId } = await fixture(t)
  const signingSecret = 'a'.repeat(32)
  const workspaceId = 'T01234567'
  const channelId = 'C01234567'
  const { id } = command({ type: 'webhook.configureSlack', spaceId: space.id, workspaceId, channelId, signingSecret })
  const endpoint = `${base}/webhooks/slack/${id}`
  function send(payload, secret = signingSecret) {
    const body = JSON.stringify(payload)
    const timestamp = currentSeconds()
    return fetch(endpoint, {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'X-Slack-Request-Timestamp': timestamp,
        'X-Slack-Signature': 'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex') },
    })
  }
  const challenge = { type: 'url_verification', challenge: 'challenge-123' }
  assert.deepEqual(await (await send(challenge)).json(), { challenge: 'challenge-123' })
  assert.equal((await send(challenge, 'incorrect')).status, 401)
  const event = {
    type: 'event_callback', team_id: workspaceId, event_id: 'Ev01234567',
    event: { type: 'message', channel: channelId, user: 'U01234567', text: 'Create a task from this channel.' },
  }
  assert.deepEqual(await (await send({ ...event, team_id: 'T999999' })).json(), { ignored: true })
  assert.deepEqual(await (await send({ ...event, event: { ...event.event, channel: 'C999999' } })).json(), { ignored: true })
  assert.deepEqual(await (await send({ ...event, event: { ...event.event, bot_id: 'B01234567' } })).json(), { ignored: true })
  assert.deepEqual(await (await send(event)).json(), { accepted: true, duplicate: false })
  assert.deepEqual(await (await send(event)).json(), { accepted: false, duplicate: true })
  const [task] = store.snapshot(token, organizationId).project.tasks
  assert.equal(task.title, event.event.text)
  assert.equal(task.external.provider, 'slack')
  command({ type: 'webhook.disable', spaceId: space.id, kind: 'slack' })
  assert.equal((await send(event)).status, 401)
})
