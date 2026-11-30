import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer as httpServer } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { connect, createServer as netServer } from 'node:net'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'

const exec = promisify(execFile)
const portable = process.env.CREWMESH_TEST_PORTABLE_DIR
const executable = portable ? join(portable, 'CrewMesh.exe') : process.execPath
const cli = portable ? join(portable, 'resources/app/out/team-server/cli/main.js') : resolve('out/team-server/cli/main.js')
const transport = resolve('out/team-server/cli/machine-proxy.js')
function opensslPath() {
  const candidates = ['openssl']
  if (process.platform === 'win32') {
    try { candidates.push(resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim(), '..', '..', '..', 'usr', 'bin', 'openssl.exe')) } catch {}
    if (process.env.ProgramFiles) candidates.push(join(process.env.ProgramFiles, 'Git', 'usr', 'bin', 'openssl.exe'))
  }
  return candidates.find(path => { try { execFileSync(path, ['version'], { stdio: 'ignore', windowsHide: true }); return true } catch { return false } })
}

// Runs in a child because Node reads NODE_EXTRA_CA_CERTS only at startup.
test('machine HTTPS traffic uses CONNECT, fails closed, and bypasses loopback', { timeout: 90000 }, async t => {
  const openssl = opensslPath()
  if (!openssl) { t.skip('OpenSSL is unavailable for the local TLS fixture'); return }
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-proxy-'))
  const key = join(root, 'key.pem'), cert = join(root, 'cert.pem')
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=team.test', '-addext', 'subjectAltName=DNS:team.test,DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore', windowsHide: true })
  const requests = [], connects = [], sockets = new Set()
  const origin = httpsServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ path: req.url, authorization: req.headers.authorization, body })
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, machineId: '12345678-1234-1234-1234-123456789abc', token: `mach_${'x'.repeat(43)}`, heartbeatMs: 1000 }))
  })
  origin.listen(0, '127.0.0.1'); await once(origin, 'listening')
  const proxy = httpServer((_req, res) => { res.writeHead(405); res.end() })
  const secureProxy = httpsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (_req, res) => { res.writeHead(405); res.end() })
  const socksHandshakes = []
  const socks = netServer(client => {
    sockets.add(client); client.on('close', () => sockets.delete(client))
    client.on('error', () => {})
    let buffer = Buffer.alloc(0), stage = 0
    const receive = chunk => {
      buffer = Buffer.concat([buffer, chunk])
      if (stage === 0 && buffer.length >= 2 && buffer.length >= 2 + buffer[1]) {
        const greeting = buffer.subarray(0, 2 + buffer[1]); socksHandshakes.push(greeting)
        buffer = buffer.subarray(greeting.length); stage = 1; client.write(Buffer.from([5, 0]))
      }
      if (stage !== 1 || buffer.length < 5) return
      const addressLength = buffer[3] === 3 ? 1 + buffer[4] : buffer[3] === 1 ? 4 : buffer[3] === 4 ? 16 : 0
      if (!addressLength || buffer.length < 4 + addressLength + 2) return
      const handshake = buffer.subarray(0, 4 + addressLength + 2); socksHandshakes.push(handshake)
      const remainder = buffer.subarray(handshake.length); stage = 2; client.removeListener('data', receive)
      const upstream = connect(origin.address().port, '127.0.0.1', () => {
        client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]))
        if (remainder.length) upstream.write(remainder)
        client.pipe(upstream); upstream.pipe(client)
      })
      sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream))
      upstream.on('error', () => client.destroy()); client.on('error', () => upstream.destroy())
    }
    client.on('data', receive)
  })
  const forwardConnect = (req, client, head) => {
    connects.push({ url: req.url, headers: req.headers })
    sockets.add(client); client.on('close', () => sockets.delete(client))
    const upstream = connect(origin.address().port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      client.pipe(upstream); upstream.pipe(client)
    })
    sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream))
    upstream.on('error', () => client.destroy()); client.on('error', () => upstream.destroy())
  }
  proxy.on('connect', forwardConnect)
  secureProxy.on('connect', forwardConnect)
  proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening')
  secureProxy.listen(0, '127.0.0.1'); await once(secureProxy, 'listening')
  socks.listen(0, '127.0.0.1'); await once(socks, 'listening')
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => secureProxy.close(resolve)), new Promise(resolve => socks.close(resolve)), new Promise(resolve => origin.close(resolve))])
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const env = { ...process.env, LOCALAPPDATA: join(root, 'local'), APPDATA: join(root, 'roaming'), USERPROFILE: join(root, 'home'),
    XDG_STATE_HOME: join(root, 'state'), NODE_EXTRA_CA_CERTS: cert }
  delete env.NODE_TLS_REJECT_UNAUTHORIZED
  delete env.CREWMESH_MACHINE_CODE; delete env.CREWMESH_TOKEN
  if (portable) env.ELECTRON_RUN_AS_NODE = '1'; else delete env.ELECTRON_RUN_AS_NODE
  const run = async (...args) => (await exec(executable, [cli, ...args], { env, windowsHide: true, timeout: 10000 })).stdout
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`
  const originalDesktopDir = process.platform === 'win32'
    ? join(env.LOCALAPPDATA, 'CrewMesh', 'machine-daemon') : join(env.XDG_STATE_HOME, 'crewmesh', 'machine-daemon')
  mkdirSync(originalDesktopDir, { recursive: true })
  writeFileSync(join(originalDesktopDir, 'desktop-proxy.json'), JSON.stringify({ mode: 'manual', proxyUrl }))
  await run('machine', 'proxy', 'set', 'manual', '--proxy-url', proxyUrl)
  const code = 'pairing_code_that_must_be_hidden'
  const token = 'mach_secret_bearer_token'
  const send = async (url, childEnv = env) => exec(process.execPath, ['--input-type=module', '-e', `
    import { machineFetch } from ${JSON.stringify(pathToFileURL(transport).href)};
    const { response, close } = await machineFetch(new URL(process.argv[1]), { method: 'POST', headers: { authorization: 'Bearer ' + process.argv[2], 'content-type': 'application/json' }, body: JSON.stringify({code: process.argv[3]}) });
    try { if (!response.ok || !(await response.json()).ok) throw new Error('bad response') } finally { await close() }
  `, url, token, code], { env: childEnv, windowsHide: true, timeout: 10000 })
  await send(`https://team.test:${origin.address().port}/api/machines/enroll`)
  assert.equal(connects.length, 1)
  assert.equal(connects[0].url, `team.test:${origin.address().port}`)
  assert.ok(!JSON.stringify(connects).includes(token) && !JSON.stringify(connects).includes(code))
  assert.equal(requests[0].authorization, `Bearer ${token}`)
  assert.equal(JSON.parse(requests[0].body).code, code)
  const untrustedEnv = { ...env }; delete untrustedEnv.NODE_EXTRA_CA_CERTS
  await assert.rejects(send(`https://team.test:${origin.address().port}/api/machines/enroll`, untrustedEnv))
  assert.equal(requests.length, 1)
  await send(`https://127.0.0.1:${origin.address().port}/api/machines/presence`)
  assert.equal(connects.length, 2)
  assert.equal(requests.length, 2)
  await run('machine', 'proxy', 'set', 'desktop')
  await send(`https://team.test:${origin.address().port}/api/machines/presence`)
  assert.equal(connects.length, 3)
  assert.equal(requests.length, 3)
  await run('machine', 'proxy', 'set', 'manual', '--proxy-url', 'http://127.0.0.1:1')
  await assert.rejects(send(`https://team.test:${origin.address().port}/api/machines/presence`))
  assert.equal(requests.length, 3)
  await run('machine', 'proxy', 'set', 'manual', '--proxy-url', `socks5://127.0.0.1:${socks.address().port}`)
  await send(`https://team.test:${origin.address().port}/api/machines/presence`)
  assert.equal(requests.length, 4)
  assert.equal(socksHandshakes.length, 2)
  assert.ok(!Buffer.concat(socksHandshakes).includes(token) && !Buffer.concat(socksHandshakes).includes(code))
  await run('machine', 'proxy', 'set', 'manual', '--proxy-url', `https://127.0.0.1:${secureProxy.address().port}`)
  const beforeSecureConnect = connects.length
  await send(`https://team.test:${origin.address().port}/api/machines/presence`)
  assert.equal(connects.length, beforeSecureConnect + 1)
  assert.equal(connects.at(-1).url, `team.test:${origin.address().port}`)
  assert.equal(JSON.parse(requests.at(-1).body).code, code)
  assert.ok(!JSON.stringify(connects.at(-1)).includes(token) && !JSON.stringify(connects.at(-1)).includes(code))
  await assert.rejects(send(`https://team.test:${origin.address().port}/api/machines/presence`, untrustedEnv))
  assert.equal(connects.length, beforeSecureConnect + 1)
  if (process.platform === 'win32') {
    const pairingCode = 'a'.repeat(32), daemonToken = `mach_${'x'.repeat(43)}`
    const daemonRun = async (args, input) => {
      const child = execFile(executable, [cli, ...args], { env, windowsHide: true, timeout: 20000 })
      let stdout = '', stderr = ''
      child.stdout.on('data', chunk => { stdout += chunk }); child.stderr.on('data', chunk => { stderr += chunk })
      child.stdin.end(input === undefined ? '' : `${input}\n`)
      await new Promise((resolve, reject) => child.once('error', reject).once('close', code => code === 0 ? resolve() : reject(new Error(`CLI exited ${code}: ${stderr}`))))
      return JSON.parse(stdout)
    }
    const status = () => daemonRun(['machine', 'daemon', 'status'])
    const until = async (expected, timeout = 15000) => {
      const deadline = Date.now() + timeout
      let state
      while (Date.now() < deadline) {
        state = await status()
        if (state.status === expected) return state
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      assert.fail(`Expected ${expected}, got ${JSON.stringify(state)}`)
    }
    try {
      await run('machine', 'proxy', 'set', 'manual', '--proxy-url', proxyUrl)
      const paired = await daemonRun(['machine', 'pair', '--server', `https://team.test:${origin.address().port}`, '--name', 'Proxy test'], pairingCode)
      assert.equal(paired.status, 'stopped')
      await daemonRun(['machine', 'daemon', 'start'])
      await until('online')
      assert.ok(requests.some(request => request.path === '/api/machines/enroll' && JSON.parse(request.body).code === pairingCode))
      assert.ok(requests.some(request => request.path === '/api/machines/presence' && request.authorization === `Bearer ${daemonToken}`))
      await run('machine', 'proxy', 'set', 'manual', '--proxy-url', 'http://127.0.0.1:1')
      await until('retrying')
      await run('machine', 'proxy', 'set', 'manual', '--proxy-url', proxyUrl)
      await until('online')
      assert.equal((await daemonRun(['machine', 'daemon', 'stop'])).status, 'stopped')
      assert.ok(!JSON.stringify(connects).includes(pairingCode) && !JSON.stringify(connects).includes(daemonToken))
    } finally { await daemonRun(['machine', 'daemon', 'stop']).catch(() => {}) }
  }
})

test('desktop and system routes select the configured proxy without changing OS settings', async () => {
  const { resolveMachineProxyRoute } = await import('../out/team-server/cli/machine-proxy.js')
  const url = 'https://team.test/api/machines/enroll'
  const proxy = 'http://127.0.0.1:8899'
  let lookups = 0
  const lookup = input => { lookups++; assert.equal(input.href, url); return proxy }
  assert.deepEqual(await resolveMachineProxyRoute(url, { settings: { mode: 'desktop' }, desktop: { mode: 'manual', proxyUrl: proxy } }, lookup), { mode: 'proxy', proxyUrl: `${proxy}/` })
  assert.equal(lookups, 0)
  assert.deepEqual(await resolveMachineProxyRoute(url, { settings: { mode: 'desktop' }, desktop: { mode: 'system' } }, lookup), { mode: 'proxy', proxyUrl: `${proxy}/` })
  assert.equal(lookups, 1)
  if (process.platform !== 'win32') {
    assert.deepEqual(await resolveMachineProxyRoute(url, { settings: { mode: 'system' }, desktop: { mode: 'direct' } }), { mode: 'environment' })
  }
  assert.deepEqual(await resolveMachineProxyRoute(url, { settings: { mode: 'system' }, desktop: { mode: 'direct' } }, () => undefined), { mode: 'direct' })
  await assert.rejects(resolveMachineProxyRoute(url, { settings: { mode: 'system' }, desktop: { mode: 'direct' } }, () => { throw new Error('system lookup failed') }))
  assert.deepEqual(await resolveMachineProxyRoute('https://127.0.0.1:1000/', { settings: { mode: 'manual', proxyUrl: proxy }, desktop: { mode: 'system' } }, () => { throw new Error('loopback must bypass system lookup') }), { mode: 'direct' })
})

