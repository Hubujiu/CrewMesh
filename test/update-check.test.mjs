import { createServer } from 'node:http'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { checkForUpdates } from '../src/main/update-check.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('checks a real local manifest and handles invalid responses', async () => {
  let response = JSON.stringify({ schema: 1, version: '0.2.12', releaseUrl: 'https://example.com/releases/0.2.12' })
  const server = await listenForTestHttp(createServer((_req, res) => res.end(response)))
  try {
    const feed = `http://127.0.0.1:${server.address().port}/manifest.json`
    assert.equal((await checkForUpdates(feed, '0.2.11', fetch)).status, 'available')
    assert.equal((await checkForUpdates(feed, '0.2.12', fetch)).status, 'current')
    response = JSON.stringify({ schema: 1, version: '0.2.13', releaseUrl: 'http://example.com/' })
    assert.equal((await checkForUpdates(feed, '0.2.11', fetch)).status, 'error')
    response = ' '.repeat(16385)
    assert.equal((await checkForUpdates(feed, '0.2.11', fetch)).status, 'error')
    assert.equal((await checkForUpdates(undefined, '0.2.11', fetch)).status, 'unconfigured')
    assert.equal((await checkForUpdates('http://example.com/manifest', '0.2.11', fetch)).status, 'error')
  } finally { server.close() }
})
