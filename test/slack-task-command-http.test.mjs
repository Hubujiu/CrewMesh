import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { slackTaskCommandPath } from '../out/team-server/shared/slack-task-commands.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { slackTaskHttpConfig } from '../out/team-server/team/slack-task-http.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('signed Slack ingress performs scoped task actions and returns private responses', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-slack-tasks-http-'))
  const file = join(root, 'workspace.json')
  const secret = '0123456789abcdef0123456789abcdef'
  const env = { CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test', CREWMESH_SLACK_APP_ID: 'A12345', CREWMESH_SLACK_SIGNING_SECRET: secret }
  const config = slackTaskHttpConfig(env)
  assert.ok(config)
  assert.equal(slackTaskHttpConfig({ ...env, CREWMESH_SLACK_PUBLIC_URL: 'http://insecure.example.test' }), undefined)
  const workspaceProvider = {
    authorizationUrl: state => `https://slack.com/oauth/v2/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', workspaceName: 'Fixture', botToken: 'fixture-workspace-token' }),
    seal: token => Buffer.from(token).toString('base64'),
  }
  const identityProvider = {
    authorizationUrl: ({ state }) => `https://slack.com/openid/connect/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', userId: 'U12345' }),
  }
  const store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider)
  const server = await listenForTestHttp(createTeamServer(store, undefined, config))
  t.after(async () => {
    await new Promise(done => server.close(done))
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-slack-tasks-http-/)
    await rm(root, { recursive: true, force: true })
  })
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-slack-http-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const command = input => store.command(owner.token, org, input)
  const space = command({ type: 'space.create', name: 'Slack QA Work', key: 'WORK', visibility: 'private', description: '' }).id
  const hidden = command({ type: 'space.create', name: 'Slack QA Hidden', key: 'HIDE', visibility: 'private', description: '' }).id
  command({ type: 'task.create', spaceId: hidden, input: { title: 'Confidential fixture', description: '' } })
  const hiddenTask = store.snapshot(owner.token, org).project.tasks.find(item => item.spaceId === hidden)
  const invite = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  store.command(member.token, null, { type: 'organization.join', code: invite.code })
  const workspaceState = new URL(store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.start' }).slackAuthorizationUrl).searchParams.get('state')
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: workspaceState, code: 'valid' }), 'connected')
  const identityState = new URL(store.slackIdentityCommand(member.token, org, { type: 'slack.identity.start' }).slackAuthorizationUrl).searchParams.get('state')
  assert.equal(await store.completeSlackIdentityAuthorization({ state: identityState, code: 'valid' }), 'connected')
  let serial = 100
  const responseUrl = 'https://hooks.slack.com/commands/private-fixture'
  async function slash(text, options = {}) {
    const form = new URLSearchParams({ team_id: 'T12345', user_id: 'U12345', channel_id: 'C12345', command: '/crewmesh',
      text, api_app_id: 'A12345', trigger_id: `${options.trigger ?? ++serial}.738474920.8088930838d88f008e0`,
      response_url: responseUrl, ...options.fields })
    const body = form.toString()
    const timestamp = String(Math.floor(Date.now() / 1000) - (options.skew ?? 0))
    const header = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`
    const started = performance.now()
    const response = await fetch(`http://127.0.0.1:${server.address().port}${slackTaskCommandPath}`, { method: 'POST',
      headers: { 'content-type': options.contentType ?? 'application/x-www-form-urlencoded',
        'x-slack-signature': options.badSignature ? 'v0=' + '0'.repeat(64) : header, 'x-slack-request-timestamp': timestamp }, body })
    return { status: response.status, json: await response.json(), elapsed: performance.now() - started }
  }
  assert.equal((await slash('new WORK Invalid signature', { badSignature: true })).status, 401)
  assert.equal((await slash('new WORK Expired signature', { skew: 301 })).status, 401)
  assert.equal((await slash('new WORK Wrong app', { fields: { api_app_id: 'A99999' } })).status, 400)
  assert.equal((await slash('new WORK Wrong media', { contentType: 'application/json' })).status, 415)
  const missing = await slash('show HIDE-99999')
  const deny = await slash(`show ${hiddenTask.key}`)
  assert.equal(deny.json.text, missing.json.text)
  assert.equal(deny.json.response_type, 'ephemeral')
  assert.ok(!JSON.stringify(await slash('list HIDE')).includes('Confidential fixture'))
  assert.ok(!JSON.stringify(await slash('new WORK No identity', { fields: { user_id: 'U99999' } })).includes('No identity'))
  assert.ok((await slash('help')).json.text.includes('/crewmesh new SPACE'))
  const title = '跟进 <@U99999> & reviewers'
  const first = await slash(`new WORK ${title}`, { trigger: 900 })
  assert.equal(first.status, 200)
  assert.ok(first.elapsed < 2500, `slash command took ${first.elapsed} ms`)
  assert.equal(first.json.response_type, 'ephemeral')
  assert.equal(first.json.blocks[0].text.type, 'plain_text')
  assert.ok(first.json.text.includes('&lt;@U99999&gt;'))
  const task = store.snapshot(member.token, org).project.tasks.find(item => item.spaceId === space)
  assert.equal(task.title, title)
  assert.ok(first.json.blocks[1].elements[0].text.includes(`https://team.example.test/task/${task.id}?organization=${org}`))
  assert.match((await slash(`new WORK ${title}`, { trigger: 900 })).json.text, /处理|重复/)
  assert.equal(store.snapshot(member.token, org).project.tasks.filter(item => item.spaceId === space).length, 1)
  assert.ok((await slash('list WORK 跟进')).json.text.includes(task.key))
  assert.ok((await slash(`show ${task.key}`)).json.text.includes(task.key))
  await slash(`title ${task.key} 新标题`)
  assert.equal(store.snapshot(member.token, org).project.tasks.find(item => item.id === task.id).title, '新标题')
  const options = await slash(`status ${task.key}`)
  assert.ok(options.json.text.includes('进行中'))
  assert.match((await slash(`status ${task.key} 无效状态`)).json.text, /状态无法匹配/)
  await slash(`status ${task.key} 进行中`)
  assert.notEqual(store.snapshot(member.token, org).project.tasks.find(item => item.id === task.id).status, task.status)
  command({ type: 'space.member', id: space, accountId: member.account.id, role: null })
  const deniedAfterRemoval = await slash(`show ${task.key}`)
  assert.ok(!deniedAfterRemoval.json.text.includes('新标题'))
  const persisted = await readFile(file, 'utf8')
  assert.ok(!persisted.includes(responseUrl) && !persisted.includes(secret))
})
