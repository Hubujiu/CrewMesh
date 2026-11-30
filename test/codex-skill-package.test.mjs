import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { readCodexSkillPackage } = await vite.ssrLoadModule('/src/main/codex-skill-import.ts')
const { SkillLibrary } = await vite.ssrLoadModule('/src/main/ecosystem.ts')

test('selected package preserves text and binary assets through library save and reopen', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-skill-package-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'selected')
  await mkdir(join(root, 'references'), { recursive: true })
  await mkdir(join(root, 'assets'))
  const main = join(root, 'SKILL.md')
  await writeFile(main, '---\nname: Sample\ndescription: Example\n---\n\n# Body\n')
  await writeFile(join(root, 'references', 'guide.md'), 'Guidance')
  await writeFile(join(root, 'assets', 'image.bin'), Buffer.from([0, 255, 1]))
  const preview = await readCodexSkillPackage(main)
  assert.equal(preview.body, '# Body')
  assert.deepEqual(preview.supportFiles, [
    { path: 'assets/image.bin', encoding: 'base64', content: 'AP8B', size: 3 },
    { path: 'references/guide.md', encoding: 'utf8', content: 'Guidance', size: 8 },
  ])
  await writeFile(join(root, 'references', 'guide.md'), 'Changed after preview')
  const library = new SkillLibrary(join(dir, 'library'))
  const saved = await library.save('account', 'space', preview)
  const reopened = await new SkillLibrary(join(dir, 'library')).read('account', 'space', saved.libraryId)
  assert.deepEqual(reopened.supportFiles, preview.supportFiles)
  assert.equal(await readFile(join(dir, 'selected', 'references', 'guide.md'), 'utf8'), 'Changed after preview')
})

test('ignores links outside the selected directory and enforces package limits', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-skill-boundary-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'selected'), outside = join(dir, 'outside')
  await mkdir(root); await mkdir(outside)
  const main = join(root, 'SKILL.md')
  await writeFile(main, '---\nname: Sample\n---\n\n# Body\n')
  await writeFile(join(outside, 'private.txt'), 'must not import')
  await symlink(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  const preview = await readCodexSkillPackage(main)
  assert.deepEqual(preview.supportFiles, [])
  await writeFile(join(root, 'oversized.bin'), Buffer.alloc(1024 * 1024 + 1))
  await assert.rejects(readCodexSkillPackage(main), /大小限制/)
})
