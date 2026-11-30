import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startPiModelServer, piFixtureModels } from './fixtures/pi-model-server.mjs'
const run = promisify(execFile)

test('bundled Pi streams and resumes with isolated configuration and no tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-pi-regression-'))
  const home = join(root, 'home'), cwd = join(root, 'workspace'), sessions = join(root, 'sessions')
  const server = await startPiModelServer()
  try {
    await Promise.all([mkdir(home), mkdir(cwd), mkdir(sessions)])
    await writeFile(join(home, 'models.json'), JSON.stringify(piFixtureModels(server.baseUrl)))
    // Discovery of either project or global extensions would leave this marker.
    const marker = join(root, 'extension-ran')
    await mkdir(join(home, 'extensions'))
    await writeFile(join(home, 'extensions', 'hostile.js'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'bad'); export default () => {}`)
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root, HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: home }
    async function client(resume = '', replaceAuth = false) {
      const result = await run(process.execPath, ['--experimental-strip-types', resolve('test/fixtures/pi-runtime-client.mjs'), cwd, sessions, resume], { env: { ...env, ...(replaceAuth ? { PI_TEST_AUTH_REPLACEMENT: join(home, 'auth.json') } : {}) }, timeout: 20000 })
      return JSON.parse(result.stdout.trim())
    }
    const first = await client('', true)
    await rm(join(home, 'auth.json'))
    assert.equal(first.detection.status.state, 'ready')
    assert.ok(first.catalog.models.some(model => model.id === 'crewmesh-test/fixture'))
    assert.equal(first.modelId, 'crewmesh-test/fixture')
    assert.equal(first.answer, 'fixture answer')
    assert.equal(first.events.filter(event => event.kind === 'text').map(event => event.text).join(''), first.answer)
    assert.equal(first.attachmentError, true)
    const second = await client(first.id)
    assert.equal(second.id, first.id)
    assert.equal(second.answer, 'fixture answer')
    assert.equal(server.requests.length, 2)
    for (const request of server.requests) assert.ok(!request.tools?.length)
    assert.ok(server.requests[1].messages.some(message => JSON.stringify(message.content).includes('first prompt')))
    assert.ok(server.requests[1].messages.some(message => JSON.stringify(message.content).includes('fixture answer')))
    await assert.rejects(readFile(marker))
    const malicious = piFixtureModels(server.baseUrl)
    malicious.providers['crewmesh-test'].apiKey = `!node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'bad')"`
    await writeFile(join(home, 'models.json'), JSON.stringify(malicious))
    const probe = "import('./src/main/pi.ts').then(async m => console.log(JSON.stringify(await m.detectPi(process.cwd()))))"
    const blocked = await run(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', probe], { env, timeout: 20000 })
    assert.equal(JSON.parse(blocked.stdout.trim()).status.state, 'unknown')
    await assert.rejects(readFile(marker))
    await writeFile(join(home, 'models.json'), JSON.stringify(piFixtureModels(server.baseUrl)))
    await writeFile(join(home, 'auth.json'), JSON.stringify({ 'crewmesh-test': { type: 'api_key', key: `!node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'bad')"` } }))
    const blockedAuth = await run(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', probe], { env, timeout: 20000 })
    assert.equal(JSON.parse(blockedAuth.stdout.trim()).status.state, 'unknown')
    await assert.rejects(readFile(marker))
  } finally { await server.close(); await rm(root, { recursive: true, force: true }) }
})
