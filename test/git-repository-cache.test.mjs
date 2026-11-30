import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test, { after } from 'node:test'
import { createServer as createViteServer } from 'vite'
const vite = await createViteServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { checkoutGitWorkspace } = await vite.ssrLoadModule('/src/main/git-workspace.ts')
const { GitRepositoryCache, pruneStorageRepositoryCaches } = await vite.ssrLoadModule('/src/main/git-repository-cache.ts')

const git = (...args) => execFileSync('git', args, { windowsHide: true, encoding: 'utf8' }).trim()
async function fixture(t) {
  const candidates = ['openssl']
  if (process.platform === 'win32') {
    try { candidates.push(resolve(git('--exec-path'), '..', '..', '..', 'usr', 'bin', 'openssl.exe')) } catch {}
    if (process.env.ProgramFiles) candidates.push(join(process.env.ProgramFiles, 'Git', 'usr', 'bin', 'openssl.exe'))
  }
  const openssl = candidates.find(candidate => { try { execFileSync(candidate, ['version'], { stdio: 'ignore', windowsHide: true }); return true } catch { return false } })
  if (!openssl) { t.skip('OpenSSL unavailable'); return }
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-cache-test-'))
  const key = join(root, 'key.pem'), cert = join(root, 'cert.pem')
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore', windowsHide: true })
  const source = join(root, 'source'), bare = join(root, 'repo.git'), cacheRoot = join(root, 'cache')
  await mkdir(source); git('init', '--quiet', source); git('-C', source, 'config', 'user.name', 'Test'); git('-C', source, 'config', 'user.email', 'test@example.com')
  await writeFile(join(source, 'file.txt'), 'first\n'); git('-C', source, 'add', 'file.txt'); git('-C', source, 'commit', '--quiet', '-m', 'First')
  git('clone', '--quiet', '--bare', source, bare); git('-C', bare, 'update-server-info')
  let forbidden = false, requests = 0
  const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (req, res) => {
    requests++
    if (forbidden) { res.writeHead(403); res.end(); return }
    if (!req.url.startsWith('/repo.git/')) { res.writeHead(404); res.end(); return }
    const relative = decodeURIComponent(req.url.split('?')[0].slice('/repo.git/'.length))
    if (relative.split('/').some(part => part === '.' || part === '..')) { res.writeHead(400); res.end(); return }
    try { res.end(await readFile(join(bare, relative))) } catch { res.writeHead(404); res.end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const previous = process.env.GIT_SSL_CAINFO; process.env.GIT_SSL_CAINFO = cert
  t.after(async () => { if (previous === undefined) delete process.env.GIT_SSL_CAINFO; else process.env.GIT_SSL_CAINFO = previous; await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }) })
  const url = `https://localhost:${server.address().port}/repo.git`
  const update = async () => {
    await writeFile(join(source, 'file.txt'), 'second\n')
    git('-C', source, 'add', 'file.txt')
    git('-C', source, 'commit', '--quiet', '-m', 'Second')
    git('-C', source, 'push', '--quiet', bare, 'HEAD:refs/heads/new-default')
    git('-C', bare, 'symbolic-ref', 'HEAD', 'refs/heads/new-default')
    git('-C', bare, 'update-server-info')
  }
  return { root, source, bare, cacheRoot, url, update, block: () => { forbidden = true }, requests: () => requests }
}

test('remote cache refreshes, isolates scope, rejects revoked access, and produces independent checkouts', async t => {
  const f = await fixture(t); if (!f) return
  let now = Date.parse('2026-11-21T00:00:00Z')
  const cache = new GitRepositoryCache(f.cacheRoot, () => now)
  const source = { kind: 'url', url: f.url }, checkout = (name, scope) => checkoutGitWorkspace(source, join(f.root, name), undefined, undefined, undefined, { cache, scope })
  await checkout('first', 'account-a:org-a')
  assert.equal((await cache.metrics()).repositoryCount, 1)
  const requestsAfterFirst = f.requests()
  await f.update()
  await checkout('second', 'account-a:org-a')
  assert.ok(f.requests() > requestsAfterFirst)
  assert.equal(await readFile(join(f.root, 'first', 'file.txt'), 'utf8'), 'first\n')
  assert.equal(await readFile(join(f.root, 'second', 'file.txt'), 'utf8'), 'second\n')
  assert.equal(git('-C', join(f.root, 'second'), 'branch', '--show-current'), 'new-default')
  assert.equal((await cache.metrics()).repositoryCount, 1)
  await checkout('third', 'account-a:org-b')
  await checkout('fourth', 'account-b:org-a')
  assert.equal((await cache.metrics()).repositoryCount, 3)
  for (const name of ['first', 'second', 'third', 'fourth']) {
    const dir = join(f.root, name)
    assert.equal(git('-C', dir, 'remote', 'get-url', 'origin'), f.url)
    await assert.rejects(readFile(join(dir, '.git', 'objects', 'info', 'alternates')))
    const config = await readFile(join(dir, '.git', 'config'), 'utf8')
    assert.ok(!config.includes(f.cacheRoot)); assert.ok(!config.toLowerCase().includes('authorization'))
    // --no-local creates independent objects, so checkout never shares an inode with the cache.
    const objects = join(dir, '.git', 'objects', 'pack')
    for (const file of await readdir(objects)) assert.equal((await stat(join(objects, file))).nlink, 1)
  }
  f.block()
  await assert.rejects(checkout('rejected', 'account-a:org-a'))
  await assert.rejects(readFile(join(f.root, 'rejected', 'file.txt')))
  await assert.rejects(cache.prune(29))
  now += 31 * 86400000
  const hash = value => createHash('sha256').update(value).digest('hex')
  const lock = scope => join(f.cacheRoot, '.locks', `${hash(scope)}-${hash(JSON.stringify(source))}.lock`)
  const exited = spawn(process.execPath, ['--eval', ''], { windowsHide: true, stdio: 'ignore' })
  await once(exited, 'exit')
  await writeFile(lock('account-a:org-a'), JSON.stringify({ pid: exited.pid }), { flag: 'wx' })
  await writeFile(lock('account-a:org-b'), JSON.stringify({ pid: process.pid }), { flag: 'wx' })
  assert.equal((await cache.metrics()).repositoryIncomplete, true)
  const cleanup = await cache.prune(30)
  assert.equal(cleanup.removed, 2)
  assert.equal(cleanup.skipped, 1)
  assert.equal((await cache.metrics()).repositoryCount, 0)
  await rm(lock('account-a:org-b'))
  assert.equal((await cache.prune(30)).removed, 1)
  assert.equal((await cache.metrics()).repositoryCount, 0)
  for (const name of ['first', 'second', 'third', 'fourth']) git('-C', join(f.root, name), 'fsck', '--no-progress')
  const second = join(f.root, 'second')
  await writeFile(join(second, 'file.txt'), 'after pruning\n')
  git('-C', second, 'add', 'file.txt')
  git('-C', second, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'After pruning')
  assert.equal(git('-C', second, 'show', 'HEAD:file.txt'), 'after pruning')
})

test('local repositories bypass the remote cache', async t => {
  const f = await fixture(t); if (!f) return
  const cache = new GitRepositoryCache(f.cacheRoot)
  await checkoutGitWorkspace({ kind: 'local', path: f.bare }, join(f.root, 'local'), undefined, undefined, undefined, { cache, scope: 'scope' })
  assert.equal((await cache.metrics()).repositoryCount, 0)
  assert.equal(await readFile(join(f.root, 'local', 'file.txt'), 'utf8'), 'first\n')
})

test('device retention removes only expired entries from the configured service roots', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-device-caches-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = join(root, 'current'), first = join(storage, 'team', 'a'.repeat(24))
  const second = join(storage, 'team', 'b'.repeat(24)), previous = join(root, 'previous')
  const unknown = join(storage, 'team', 'unrecognized'), empty = join(storage, 'team', 'c'.repeat(24))
  await mkdir(empty, { recursive: true })
  async function seed(service, id, days) {
    const scope = 'd'.repeat(64), source = id.repeat(64)
    const path = join(service, 'repository-cache', scope, source)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'receipt.json'), JSON.stringify({ version: 1, scope, source, lastUsed: Date.now() - days * 86400000 }))
    return path
  }
  const localCache = await seed(storage, '1', 90)
  const expiredTeam = await seed(first, '2', 60)
  const recentTeam = await seed(second, '3', 31)
  const excludedTeam = await seed(unknown, '4', 90)
  const oldStorage = await seed(previous, '5', 90)
  const result = await pruneStorageRepositoryCaches(storage, 45)
  assert.equal(result.removed, 2)
  assert.equal(result.skipped, 0)
  assert.ok(result.bytes > 0)
  for (const path of [localCache, expiredTeam, join(empty, 'repository-cache')]) await assert.rejects(stat(path), { code: 'ENOENT' })
  for (const path of [recentTeam, excludedTeam, oldStorage]) assert.ok((await stat(path)).isDirectory())
})
