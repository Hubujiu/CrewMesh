import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

test('superseded address refresh rejects instead of returning a stale workspace', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-address-refresh-'))
  const credentials = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value, 'utf8'),
    decryptString: value => value.toString('utf8'),
  }
  const vite = await createServer({
    configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(async () => { await vite.close(); await rm(directory, { recursive: true, force: true }) })
  const { WorkspaceSession } = await vite.ssrLoadModule('/src/main/workspace.ts')
  const account = { id: 'fixture-account', name: 'Fixture', bio: '' }
  const accountFile = join(directory, 'accounts.json')
  await writeFile(accountFile, JSON.stringify({ currentId: account.id, organizations: {},
    accounts: [{ account, credentials: credentials.encryptString('fixture').toString('base64') }] }))
  const pending = []
  const requests = []
  const session = new WorkspaceSession({
    snapshot: () => new Promise(resolve => pending.push(resolve)),
    command: async (token, organizationId, command) => {
      requests.push({ token, organizationId, command })
      return { document: organizationId === 'target-organization' ? { id: command.id, content: 'private fixture' } : undefined }
    },
  }, accountFile, 'http://127.0.0.1:4718', credentials)
  const view = slug => ({
    ...session.view, organizationId: 'fixture-organization', organizations: [{ id: 'fixture-organization', name: 'Fixture', role: 'owner', brand: { slug } }],
  })
  const initial = session.refresh()
  pending.shift()(view('former-address'))
  await initial
  const strictRefresh = session.refresh(true)
  const regularRefresh = session.refresh()
  const late = pending.shift()
  pending.shift()(view('current-address'))
  await regularRefresh
  late(view('former-address'))
  await assert.rejects(strictRefresh, /组织状态刚刚更新/)
  assert.equal(session.view.organizations[0].brand.slug, 'current-address')
  await t.test('preflights a document in the target organization without switching or returning its content', async () => {
    assert.equal(await session.canOpenDocument('target-organization', 'document-id'), true)
    assert.equal(await session.canOpenDocument('denied-organization', 'document-id'), false)
    assert.equal(session.view.organizationId, 'fixture-organization')
    assert.deepEqual(requests[0], { token: 'fixture', organizationId: 'target-organization', command: { type: 'document.open', id: 'document-id' } })
  })
  await t.test('records the binding receipt even if the next snapshot cannot reach the team server', async () => {
    const file = join(directory, 'hosted-accounts.json')
    const account = { id: 'hosted-member', name: 'Fixture', bio: '' }
    await writeFile(file, JSON.stringify({ currentId: account.id, organizations: {},
      accounts: [{ account, credentials: Buffer.from('opaque-fixture-session').toString('base64') }] }))
    let bound = false
    const hosted = new WorkspaceSession({
      snapshot: async () => {
        if (bound) throw new Error('Temporary snapshot outage')
        return { ...hosted.view, account, loginEmailBinding: { available: true } }
      },
      command: async (_token, _organizationId, command) => {
        assert.equal(command.ifActorId, account.id)
        bound = true
        return { loginEmail: 'fixture@example.test' }
      },
    }, file, 'https://example.test', credentials)
    await hosted.refresh()
    const confirmation = { type: 'profile.loginEmail.confirm', ifActorId: account.id,
      ifChallengeId: 'fixture-proof', code: '000000', password: 'ephemeral-password' }
    await assert.rejects(hosted.command({ ...confirmation, ifActorId: 'different-account' }), /无法绑定/)
    assert.equal(bound, false)
    await hosted.command(confirmation)
    assert.equal(hosted.account.current.email, 'fixture@example.test')
    const saved = await readFile(file, 'utf8')
    assert.equal(JSON.parse(saved).accounts[0].account.email, 'fixture@example.test')
    assert.equal(saved.includes(confirmation.password), false)
  })
})
