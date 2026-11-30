import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { previewSkillUrl } = await vite.ssrLoadModule('/src/main/skill-url-import.ts')
const sample = { files: [{ path: 'SKILL.md', contents: '---\nname: demo\ndescription: Sample\n---\n\n# Use carefully\n' }, { path: 'scripts/run.sh', contents: 'echo ignored' }] }
const reply = value => new Response(JSON.stringify(value))

test('previews a Skills.sh skill from the fixed public snapshot host', async () => {
  const result = await previewSkillUrl('https://www.skills.sh/vercel-labs/skills/find-skills', async (url, init) => {
    assert.equal(url, 'https://skills.sh/api/download/vercel-labs/skills/find-skills')
    assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error'); assert.ok(init.signal)
    return reply(sample)
  })
  assert.deepEqual(result, { name: 'demo', description: 'Sample', body: '# Use carefully', sourceUrl: 'https://skills.sh/vercel-labs/skills/find-skills', additionalFiles: 1, supportFiles: [{ path: 'scripts/run.sh', encoding: 'utf8', content: 'echo ignored', size: 12 }] })
})

test('rejects unsafe URLs and malformed, duplicate, excessive or invalid snapshots', async () => {
  for (const url of ['https://evil.example/a/b/c', 'http://skills.sh/a/b/c', 'https://skills.sh/a/b/c?x=1', 'https://user@skills.sh/a/b/c', 'https://skills.sh/a/b/../c', 'https://skills.sh/a/b/c/d', 'https://skills.sh/a/b/%2e%2e']) await assert.rejects(previewSkillUrl(url, async () => { throw Error('must not fetch') }))
  await assert.rejects(previewSkillUrl('https://skills.sh/a/b/c', async () => new Response('', { status: 404 })), /404/)
  await assert.rejects(previewSkillUrl('https://skills.sh/a/b/c', async () => reply({ files: [] })), /快照/)
  await assert.rejects(previewSkillUrl('https://skills.sh/a/b/c', async () => reply({ files: [sample.files[0], sample.files[0]] })), /仅包含一个/)
  await assert.rejects(previewSkillUrl('https://skills.sh/a/b/c', async () => reply({ files: [{ path: 'SKILL.md', contents: 'x'.repeat(17000) }] })), /16 KB/)
  await assert.rejects(previewSkillUrl('https://skills.sh/a/b/c', async () => new Response('x'.repeat(1024 * 1024 + 1))), /1 MB/)
})

test('times out a stalled request', async () => {
  const original = globalThis.setTimeout; globalThis.setTimeout = callback => original(callback, 1)
  try { await assert.rejects(previewSkillUrl('https://skills.sh/a/b/c', async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))), /超时/) }
  finally { globalThis.setTimeout = original }
})


test('long descriptions are explicitly marked and shortened without altering the body', async () => {
  const result = await previewSkillUrl('https://skills.sh/a/b/c', async () => reply({ files: [{ path: 'SKILL.md', contents: `---\nname: demo\ndescription: ${'x'.repeat(250)}\n---\n\n# Body` }] }))
  assert.equal(result.description.length, 240)
  assert.equal(result.descriptionTruncated, true)
  assert.equal(result.body, '# Body')
})

test('snapshot support file paths and bytes are validated before preview', async () => {
  const url = 'https://skills.sh/a/b/c'
  for (const path of ['../escape', 'dir/CON.txt', 'dir/a:stream', 'SKILL.MD']) {
    await assert.rejects(previewSkillUrl(url, async () => reply({ files: [sample.files[0], { path, contents: 'x' }] })))
  }
  await assert.rejects(previewSkillUrl(url, async () => reply({ files: [sample.files[0], { path: 'A/x', contents: 'x' }, { path: 'a/y', contents: 'x' }] })), /冲突/)
})
