import { test } from 'node:test'
import assert from 'node:assert/strict'
import { githubRepositories, githubIssues, githubIdentity } from '../src/main/github-import.ts'
const issue = { id: 12345, title: 'Fix bug', body: 'Details', state: 'closed', html_url: 'https://github.com/acme/repo/issues/1' }
const json = (data, headers = {}) => new Response(JSON.stringify(data), { headers })

test('retrieves only the authenticated identity with redirects disabled', async () => {
  const identity = await githubIdentity('token', async (url, init) => {
    assert.equal(url, 'https://api.github.com/user')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.Authorization, 'Bearer token')
    return json({ login: 'octocat', email: 'private@example.com' })
  })
  assert.deepEqual(identity, { login: 'octocat' })
  await assert.rejects(githubIdentity('token', async () => json({ login: '../bad' })), /用户/)
  await assert.rejects(githubIdentity('token', async () => json([])), /用户/)
  await assert.rejects(githubRepositories(1, 'token', async () => json({ login: 'octocat' })), /格式/)
})

test('discovers repositories using a bounded authenticated GET', async () => {
  const result = await githubRepositories(2, 'token', async (url, init) => {
    assert.equal(url, 'https://api.github.com/user/repos?per_page=100&page=2&sort=updated')
    assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error'); assert.equal(init.headers.Authorization, 'Bearer token')
    return json([{ full_name: 'acme/repo', private: true }], { Link: '<https://api.github.com/user/repos?page=3>; rel="next"' })
  })
  assert.deepEqual(result, { items: [{ fullName: 'acme/repo', private: true }], hasNext: true })
})

test('previews issues with stable IDs and skips pull requests', async () => {
  const result = await githubIssues('acme/repo', 1, 'token', async (url) => {
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/acme\/repo\/issues\?/)
    return json([issue, { ...issue, pull_request: {} }])
  })
  assert.deepEqual(result.items, [{ title: 'Fix bug', description: 'Details', status: 'done', external: { provider: 'github', id: '12345', url: issue.html_url } }])
  assert.deepEqual(result.errors, [])
})

test('rejects invalid input, API errors, oversized responses and unsafe links', async () => {
  await assert.rejects(githubIssues('../repo', 1, 'token'), /仓库/)
  await assert.rejects(githubRepositories(1001, 'token'), /页码/)
  await assert.rejects(githubRepositories(1, '', async () => json([])), /密钥/)
  await assert.rejects(githubRepositories(1, 'token', async () => new Response('', { status: 403 })), /403/)
  await assert.rejects(githubRepositories(1, 'token', async () => new Response('[]', { headers: { 'content-length': '4194305' } })), /4 MB/)
  const result = await githubIssues('a/b', 1, 'token', async () => json([{ ...issue, html_url: 'https://evil.example/' }]))
  assert.equal(result.errors.length, 1)
})

test('aborts a timed-out request', async () => {
  const original = globalThis.setTimeout; globalThis.setTimeout = callback => original(callback, 1)
  try { await assert.rejects(githubRepositories(1, 'token', async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))), /超时/) }
  finally { globalThis.setTimeout = original }
})
