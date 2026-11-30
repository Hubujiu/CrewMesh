import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { withLinuxPairing } from '../out/team-server/cli/linux-pairing.js'

test('Linux saved runner pairing is private, exclusive and bound to its original team server', { skip: process.platform !== 'linux' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-linux-pairing-'))
  const previous = process.env.CREWMESH_MACHINE_STATE_DIR
  process.env.CREWMESH_MACHINE_STATE_DIR = directory
  t.after(async () => {
    if (previous === undefined) delete process.env.CREWMESH_MACHINE_STATE_DIR
    else process.env.CREWMESH_MACHINE_STATE_DIR = previous
    await rm(directory, { recursive: true, force: true })
  })
  const server = new URL('https://test.example')
  const credentials = { server: server.href, machineId: randomUUID(), token: 'mach_' + randomBytes(32).toString('base64url'), heartbeatMs: 30_000 }
  await withLinuxPairing(async pairing => {
    await pairing.save(credentials)
    await assert.rejects(() => withLinuxPairing(async () => {}), /already in use/)
  })
  const file = join(directory, 'foreground-pairing', 'credential.json')
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  await withLinuxPairing(async pairing => {
    assert.deepEqual(await pairing.load(server), credentials)
    await assert.rejects(() => pairing.load(new URL('https://wrong.example')), /private machine pairing/)
  })
  await chmod(file, 0o644)
  await withLinuxPairing(pairing => assert.rejects(() => pairing.load(server), /private machine pairing/))
})
