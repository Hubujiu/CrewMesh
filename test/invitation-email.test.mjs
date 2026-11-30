import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliverInvitation } from '../src/team/email.ts'

test('invitation delivery uses the same provider idempotency key and payload on retry', async () => {
  const requests = []
  const result = await deliverInvitation({ id: 'invite-id', email: 'person@example.com', code: 'secret-code' }, {
    apiKey: 'key', from: 'team@example.com', fetch: async (url, init) => {
      requests.push({ url, init })
      if (requests.length === 1) throw new Error('timeout')
      return new Response('{}', { status: 200 })
    },
  })
  assert.equal(result, 'accepted')
  assert.equal(requests.length, 2)
  assert.equal(requests[0].init.headers['Idempotency-Key'], 'organization-invite/invite-id')
  assert.equal(requests[0].init.body, requests[1].init.body)
  assert.deepEqual(JSON.parse(requests[0].init.body).to, ['person@example.com'])
})

test('unconfigured and uncertain delivery preserve the invitation for manual sharing', async () => {
  assert.equal(await deliverInvitation({ id: 'a', email: 'a@example.com', code: 'code' }, { apiKey: '', from: '' }), 'unavailable')
  let attempts = 0
  assert.equal(await deliverInvitation({ id: 'a', email: 'a@example.com', code: 'code' }, { apiKey: 'key', from: 'a@example.com', fetch: async () => { attempts++; throw new Error('offline') } }), 'uncertain')
  assert.equal(attempts, 2)
})
