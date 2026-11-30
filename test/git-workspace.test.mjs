import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createServer } from 'node:https'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { checkoutGitWorkspace, checkoutGitWorkspaceGroup } from '../src/main/git-workspace.ts'
import { githubCloneEnvironment, githubRepositoryFromUrl, validateGitSource } from '../src/main/git-source.ts'
import { agentRepositoryFolder, agentRepositoryKey, parseAgentRepository } from '../src/shared/agent-repositories.ts'
import { agentCoauthor, parseGitAuthorPolicy, resolveGitAuthor } from '../src/shared/git-author.ts'

const git = (...args) => execFileSync('git', args, { windowsHide: true, encoding: 'utf8' })
const exec = promisify(execFile)

test('validates repository sources strictly', () => {
  assert.equal(validateGitSource({ kind: 'url', url: 'https://example.com/org/repo.git' }).url, 'https://example.com/org/repo.git')
  for (const url of ['http://example.com/x', 'https://user@example.com/x', 'https://example.com/x?y', 'https://example.com/x#z', 'https://example.com/a b', 'https://example.com\\evil/x', 'file:///tmp/a']) {
    assert.throws(() => validateGitSource({ kind: 'url', url }))
  }
  assert.throws(() => validateGitSource({ kind: 'local', path: 'relative' }))
  assert.deepEqual(validateGitSource({ kind: 'github', repository: 'Owner/repo.git' }), { kind: 'github', repository: 'Owner/repo.git' })
  for (const repository of ['../repo', 'owner/.', 'owner/..', 'owner/repo/extra', 'https://github.com/owner/repo', 'owner/repo?x', 'owner\\repo', 'owner/repo name']) {
    assert.throws(() => validateGitSource({ kind: 'github', repository }))
  }
})

test('GitHub authentication is scoped to the canonical URL and disables redirects', () => {
  const env = githubCloneEnvironment('Owner/repo', 'secret-token')
  assert.equal(env.GIT_CONFIG_COUNT, '2')
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/Owner/repo.git.extraHeader')
  assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from('x-access-token:secret-token').toString('base64')}`)
  assert.equal(env.GIT_CONFIG_KEY_1, 'http.followRedirects')
  assert.equal(env.GIT_CONFIG_VALUE_1, 'false')
  assert.throws(() => githubCloneEnvironment('Owner/repo', ''))
  assert.throws(() => githubCloneEnvironment('Owner/repo', 'bad\ntoken'))
  assert.throws(() => githubCloneEnvironment('Owner/repo', 'x'.repeat(513)))
  assert.throws(() => validateGitSource({ kind: 'github', repository: `owner/${'x'.repeat(196)}` }))
  assert.equal(githubRepositoryFromUrl('https://github.com/Owner/repo.git'), 'Owner/repo.git')
  for (const url of ['https://github.com.example.test/Owner/repo', 'https://github.com@evil.test/Owner/repo', 'https://github.com/Owner/repo/issues', 'https://github.com/Owner/..']) {
    assert.equal(githubRepositoryFromUrl(url), undefined)
  }
})

test('real Git authenticates only the scoped TLS repository and does not follow redirects', async t => {
  const candidates = ['openssl']
  if (process.platform === 'win32') {
    try { candidates.push(resolve(git('--exec-path').trim(), '..', '..', '..', 'usr', 'bin', 'openssl.exe')) } catch { /* Git is checked by the test itself. */ }
    if (process.env.ProgramFiles) candidates.push(join(process.env.ProgramFiles, 'Git', 'usr', 'bin', 'openssl.exe'))
  }
  const openssl = candidates.find(candidate => {
    try { execFileSync(candidate, ['version'], { stdio: 'ignore', windowsHide: true }); return true } catch { return false }
  })
  if (!openssl) { t.skip('OpenSSL is unavailable for the local TLS fixture'); return }
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-git-tls-'))
  let server
  try {
    const key = join(root, 'key.pem'); const cert = join(root, 'cert.pem')
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore', windowsHide: true })
    const repo = join(root, 'repo.git'); const source = join(root, 'source')
    await mkdir(source)
    git('init', '--quiet', source)
    git('-C', source, 'config', 'user.name', 'Test'); git('-C', source, 'config', 'user.email', 'test@example.com')
    await writeFile(join(source, 'file.txt'), 'fixture\n')
    git('-C', source, 'add', 'file.txt'); git('-C', source, 'commit', '--quiet', '-m', 'Fixture')
    git('clone', '--quiet', '--bare', source, repo); git('-C', repo, 'update-server-info')
    const token = 'synthetic_token_123'; const authorization = `basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
    const requests = []; let redirect = false
    server = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (req, res) => {
      requests.push({ url: req.url, authorization: req.headers.authorization })
      if (redirect && req.url.startsWith('/fake/repo.git/')) { res.writeHead(302, { Location: '/other/target' }); res.end(); return }
      if (!req.url.startsWith('/fake/repo.git/') || req.headers.authorization !== authorization) { res.writeHead(403); res.end(); return }
      const relative = decodeURIComponent(req.url.split('?')[0].slice('/fake/repo.git/'.length))
      if (relative.split('/').some(part => part === '..' || part === '.')) { res.writeHead(400); res.end(); return }
      try { res.end(await readFile(join(repo, relative))) } catch { res.writeHead(404); res.end() }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const url = `https://localhost:${server.address().port}/fake/repo.git`
    const auth = githubCloneEnvironment('fake/repo', token)
    auth.GIT_CONFIG_KEY_0 = `http.${url}.extraHeader`
    const env = { ...process.env, ...auth, GIT_SSL_CAINFO: cert, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0', NO_PROXY: 'localhost,127.0.0.1' }
    const destination = join(root, 'clone')
    await exec('git', ['clone', '--quiet', url, destination], { env, windowsHide: true })
    assert.ok(requests.length > 0 && requests.every(request => request.authorization === authorization))
    const config = await readFile(join(destination, '.git', 'config'), 'utf8')
    assert.ok(config.includes(url)); assert.ok(!config.includes(token)); assert.ok(!config.includes(authorization)); assert.ok(!config.includes(auth.GIT_CONFIG_VALUE_0))
    requests.length = 0; redirect = true
    await assert.rejects(exec('git', ['clone', '--quiet', url, join(root, 'redirected')], { env, windowsHide: true }))
    assert.ok(requests.some(request => request.authorization === authorization))
    assert.ok(!requests.some(request => request.url.startsWith('/other/')))
  } finally {
    if (server) await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})

test('clones locally without changing the source and configures managed commits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-managed-git-'))
  try {
    const source = join(root, 'source')
    const bare = join(root, 'source.git')
    const destination = join(root, 'managed')
    await mkdir(source)
    git('init', '--quiet', source)
    git('-C', source, 'config', 'user.name', 'Original')
    git('-C', source, 'config', 'user.email', 'original@example.com')
    await writeFile(join(source, 'file.txt'), 'original\n')
    git('-C', source, 'add', 'file.txt')
    git('-C', source, 'commit', '--quiet', '-m', 'Initial')
    git('clone', '--quiet', '--bare', source, bare)
    const before = git('-C', bare, 'rev-parse', 'HEAD')
    await checkoutGitWorkspace({ kind: 'local', path: bare }, destination, { name: '-Managed', email: 'managed@example.com', coauthor: 'Other Person <other@example.com>' })
    assert.equal(git('-C', destination, 'config', '--local', 'core.hooksPath').trim(), join(destination, '.git', 'hooks'))
    await writeFile(join(destination, 'file.txt'), 'changed\n')
    git('-C', destination, 'add', 'file.txt')
    git('-C', destination, 'commit', '--quiet', '-m', 'Managed commit')
    assert.match(git('-C', destination, 'log', '-1', '--format=%B'), /Co-authored-by: Other Person <other@example.com>/)
    assert.equal(git('-C', destination, 'log', '-1', '--format=%an <%ae>').trim(), '-Managed <managed@example.com>')
    assert.equal(git('-C', bare, 'rev-parse', 'HEAD'), before)
    assert.equal(await readFile(join(source, 'file.txt'), 'utf8'), 'original\n')
    await assert.rejects(checkoutGitWorkspace({ kind: 'local', path: bare }, destination), /already exists/)
    assert.deepEqual((await readdir(root)).sort(), ['managed', 'source', 'source.git'])
    await assert.rejects(checkoutGitWorkspace({ kind: 'local', path: join(root, 'missing') }, join(root, 'failed')))
    assert.deepEqual((await readdir(root)).sort(), ['managed', 'source', 'source.git'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('an aborted checkout leaves no destination', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-managed-abort-'))
  try {
    const controller = new AbortController()
    controller.abort()
    const destination = join(root, 'checkout')
    await assert.rejects(checkoutGitWorkspace({ kind: 'local', path: root }, destination, undefined, controller.signal))
    assert.deepEqual(await readdir(root), [])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('checks out multiple repositories on their chosen branches and leaves no partial workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-git-group-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const names = ['first', 'second']
  const items = names.map((folder, index) => {
    const path = join(root, `${folder}-source`)
    const branch = index === 0 ? 'feature/base' : 'main'
    git('init', '--quiet', '--initial-branch=main', path)
    git('-C', path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '--quiet', '-m', 'Fixture')
    git('-C', path, 'branch', 'feature/base')
    git('-C', path, 'tag', 'tag-only')
    return { source: { kind: 'local', path }, folder, branch }
  })
  const destination = join(root, 'checkout')
  await assert.rejects(checkoutGitWorkspaceGroup([items[0], { ...items[1], branch: 'tag-only' }], destination))
  assert.deepEqual((await readdir(root)).sort(), names.map(name => `${name}-source`))
  await checkoutGitWorkspaceGroup(items, destination)
  for (const { folder, branch } of items) {
    const checkout = join(destination, folder)
    assert.equal(git('-C', checkout, 'branch', '--show-current').trim(), branch)
    assert.equal(git('-C', checkout, 'config', '--local', 'core.hooksPath').trim(), join(checkout, '.git', 'hooks'))
  }
})

test('normalizes Agent repository URLs, branches and safe checkout names', () => {
  const config = parseAgentRepository({ url: ' https://github.com/Org/Test.git ', branch: ' release/next ', description: ' Main project ' })
  assert.deepEqual(config, { url: 'https://github.com/Org/Test.git', branch: 'release/next', description: 'Main project' })
  assert.equal(agentRepositoryKey(config.url), agentRepositoryKey('https://github.com/org/test/'))
  assert.equal(agentRepositoryFolder(config, 0), '1-Test')
  for (const branch of ['HEAD', '../other', 'bad..ref', '-test', 'refs/@{abc', 'a/.hidden', 'a.lock/b', 'a\\b']) {
    assert.throws(() => parseAgentRepository({ url: config.url, branch }), /基线分支/)
  }
  assert.throws(() => parseAgentRepository({ url: 'https://name:secret@example.com/repo' }), /凭证/)
})

test('explicit author sources and inherited rules take effect on real commits', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-git-identity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'source')
  git('init', '--quiet', source)
  git('-C', source, '-c', 'user.name=Original', '-c', 'user.email=original@example.com', 'commit', '--allow-empty', '--quiet', '-m', 'Initial')
  const organization = parseGitAuthorPolicy({ name: { source: 'actor-agent' }, email: { source: 'machine' }, coauthor: { source: 'agent' } }, false)
  const localGlobal = { name: 'Former default', email: 'previous@example.com', coauthor: 'Previous <previous@example.com>' }
  const author = resolveGitAuthor({ actor: 'Test User', agent: 'Task Agent', organization, localGlobal })
  assert.deepEqual(author, { name: 'Test User + Task Agent', email: '', coauthor: agentCoauthor })
  const parent = process.platform === 'win32' ? join(root, 'checkout-'.repeat(11), 'worktree-'.repeat(3)) : root
  await mkdir(parent, { recursive: true })
  const inherited = join(parent, 'inherited')
  await checkoutGitWorkspace({ kind: 'local', path: source }, inherited, author)
  if (process.platform === 'win32') assert.equal(git('-C', inherited, 'config', '--local', 'core.longpaths').trim(), 'true')
  git('-C', inherited, '-c', 'user.email=machine@example.com', 'commit', '--allow-empty', '--quiet', '-m', 'Inherited policy')
  assert.equal(git('-C', inherited, 'log', '-1', '--format=%an <%ae>').trim(), 'Test User + Task Agent <machine@example.com>')
  assert.match(git('-C', inherited, 'log', '-1', '--format=%B'), /Co-authored-by: CrewMesh Agent <agents@crewmesh\.invalid>/)

  const space = parseGitAuthorPolicy({ name: { source: 'inherit' }, email: { source: 'custom', value: 'space@example.com' }, coauthor: { source: 'off' } }, true)
  const localSpace = { name: 'Previous space', email: '', coauthor: '' }
  const overridden = resolveGitAuthor({ actor: 'Test User', agent: 'Task Agent', organization, localGlobal, space, localSpace })
  assert.deepEqual(overridden, { name: 'Test User + Task Agent', email: 'space@example.com', coauthor: '' })
  const checkout = join(root, 'overridden')
  await checkoutGitWorkspace({ kind: 'local', path: source }, checkout, overridden)
  git('-C', checkout, 'commit', '--allow-empty', '--quiet', '-m', 'Space policy')
  assert.equal(git('-C', checkout, 'log', '-1', '--format=%an <%ae>').trim(), 'Test User + Task Agent <space@example.com>')
  assert.doesNotMatch(git('-C', checkout, 'log', '-1', '--format=%B'), /Co-authored-by:/)
  assert.equal(resolveGitAuthor({ organization, space, agentOverride: { name: 'Agent override', email: '', coauthor: '' } }).name, 'Agent override')
  assert.deepEqual(resolveGitAuthor({ localSpace, localGlobal }), { ...localGlobal, name: localSpace.name })
})


