import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkGitHubUpdates, downloadGitHubUpdate, findGitHubUpdate } from '../src/main/github-update.ts'

const payload = Buffer.from('CrewMesh release package')
const digest = createHash('sha256').update(payload).digest('hex')
const asset = { name: 'CrewMesh-0.2.253-win-x64.zip', state: 'uploaded', size: payload.length, digest: `sha256:${digest}` }
const release = (assets = [asset]) => async () => Response.json({ tag_name: 'v0.2.253', assets })

test('offers only a newer release with the expected verified Windows asset', async () => {
  const update = await checkGitHubUpdates('0.2.252', release(), true)
  assert.deepEqual(update, { status: 'available', version: '0.2.253', releaseUrl: 'https://github.com/Hubujiu/CrewMesh/releases/tag/v0.2.253', canInstall: true })
  assert.deepEqual(await checkGitHubUpdates('0.2.253', release(), true), { status: 'current' })
  assert.equal((await checkGitHubUpdates('0.2.252', release([{ ...asset, digest: null }]), true)).status, 'error')
  assert.equal((await checkGitHubUpdates('0.2.252', release(), false)).canInstall, false)
})

test('verifies streamed size and digest and restricts download redirects', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-update-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const update = await findGitHubUpdate('0.2.252', release())
  const assetUrl = 'https://release-assets.githubusercontent.com/release.zip'
  const redirect = url => Response.redirect(url, 302)
  const download = async (url, options) => {
    assert.equal(options.credentials, 'omit')
    return options.redirect === 'manual' ? redirect(assetUrl) : new Response(payload)
  }
  const archive = join(directory, 'valid.zip')
  await downloadGitHubUpdate(update, archive, download)
  assert.deepEqual(await readFile(archive), payload)
  await assert.rejects(downloadGitHubUpdate({ ...update, digest: '0'.repeat(64) }, join(directory, 'invalid.zip'), download), /SHA-256/)
  await assert.rejects(downloadGitHubUpdate({ ...update, size: 1 }, join(directory, 'oversized.zip'), download), /size/)
  await assert.rejects(downloadGitHubUpdate(update, join(directory, 'redirect.zip'), async () => redirect('https://example.com/release.zip')), /redirect/)
})
