import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { localMachineInfo } from '../src/main/local-machine.ts'

test('version probing is opt-in and retains detected paths', async () => {
  const oldPath = process.env.PATH
  process.env.PATH = dirname(process.execPath)
  try {
    const withoutProbe = await localMachineInfo()
    assert.equal(withoutProbe.tools.node, true)
    assert.equal(withoutProbe.toolVersions, undefined)
    const probed = await localMachineInfo(true)
    assert.equal(probed.toolPaths.node, withoutProbe.toolPaths.node)
    assert.equal(probed.toolVersions.node, process.version)
  } finally { process.env.PATH = oldPath }
})

test('probes remove connector and Electron environment and reject unrelated output', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-probe-'))
  const original = { ...process.env }
  try {
    const fixture = join(directory, 'fixture.js')
    await writeFile(fixture, `if (process.env.CREWMESH_SECRET || process.env.ELECTRON_RUN_AS_NODE) console.log('secret leaked'); else console.log('v20.1.2')`)
    const node = join(directory, process.platform === 'win32' ? 'node.cmd' : 'node')
    const npm = join(directory, process.platform === 'win32' ? 'npm.cmd' : 'npm')
    if (process.platform === 'win32') {
      await writeFile(node, `@"${process.execPath}" "${fixture}"\r\n`)
      await writeFile(npm, '@echo unrelated output\r\n')
    } else {
      await writeFile(node, `#!/bin/sh\n"${process.execPath}" "${fixture}"\n`)
      await writeFile(npm, '#!/bin/sh\necho unrelated output\n')
      await chmod(node, 0o755); await chmod(npm, 0o755)
    }
    process.env.PATH = directory
    process.env.CREWMESH_SECRET = 'private'
    process.env.ELECTRON_RUN_AS_NODE = '1'
    const info = await localMachineInfo(true)
    assert.equal(info.toolVersions.node, 'v20.1.2')
    assert.equal(info.tools.npm, true)
    assert.equal(info.toolVersions.npm, undefined)
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key]
    Object.assign(process.env, original)
    await rm(directory, { recursive: true, force: true })
  }
})
