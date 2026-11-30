import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
})
after(() => vite.close())
const { formatInvitationLink, parseInvitationLink } = await vite.ssrLoadModule('/src/shared/invitation-link.ts')

const inviteCode = 'abcdefghijklmnopqrstuvwxyzABCDEF'

test('invitation links round trip and normalize server origins', () => {
  for (const [server, expected] of [[undefined, undefined], ['https://Example.COM:443/', 'https://example.com'], ['http://localhost:8123/', 'http://localhost:8123'], ['http://127.0.0.1:80', 'http://127.0.0.1'], ['http://[::1]:8123', 'http://[::1]:8123']]) {
    const input = server === undefined ? { inviteCode } : { inviteCode, server }
    const parsed = expected === undefined ? { inviteCode } : { inviteCode, server: expected }
    assert.deepEqual(parseInvitationLink(formatInvitationLink(input)), parsed)
  }
})

test('rejects malformed links and untrusted server forms without connecting', () => {
  const base = `crewmesh://invite/${inviteCode}`
  const badServers = ['http://example.com', 'https://user:pass@example.com', 'https://example.com/path', 'https://example.com/?query=1', 'https://example.com/#fragment', 'file:///tmp', '', 'not a url', 'https://example.com\n']
  for (const server of badServers) {
    assert.equal(parseInvitationLink(`${base}?server=${encodeURIComponent(server)}`), undefined)
    assert.throws(() => formatInvitationLink({ inviteCode, server }))
  }
  for (const link of [base.replace('crewmesh:', 'https:'), base.replace('invite/', 'user@invite/'), `${base}/extra`, `${base}#fragment`, `${base}?unknown=x`, `${base}?server=https%3A%2F%2Fexample.com&server=https%3A%2F%2Fexample.com`, `${base}?server=%ZZ`, `${base}?`, `${base}x`, `${base}\n`, `crewmesh://invite/short`, `${base}?server=${'x'.repeat(2048)}`]) {
    assert.equal(parseInvitationLink(link), undefined, link)
  }
  assert.throws(() => formatInvitationLink({ inviteCode: 'short' }))
  assert.throws(() => formatInvitationLink({ inviteCode: `${inviteCode}\n` }))
})
