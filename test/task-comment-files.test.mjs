import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { readTaskCommentFile, commentAttachmentDownloadName, saveTaskCommentFile } = await vite.ssrLoadModule('/src/main/task-comment-files.ts')

test('desktop comment attachment IO keeps exact bytes and does not replace a file after context changes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-comment-file-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const source = join(directory, 'selected.bin')
  const destination = join(directory, 'download.bin')
  const binary = Buffer.from([0, 7, 255, 100, 13])
  await writeFile(source, binary)
  await writeFile(destination, 'existing file')
  const bytes = await readTaskCommentFile(source)
  assert.deepEqual(bytes, binary)
  await assert.rejects(saveTaskCommentFile(destination, bytes, () => { throw new Error('context changed') }), /context changed/)
  assert.equal(await readFile(destination, 'utf8'), 'existing file')
  assert.deepEqual((await readdir(directory)).sort(), ['download.bin', 'selected.bin'])
  await saveTaskCommentFile(destination, bytes, () => {})
  assert.deepEqual(await readFile(destination), binary)
  await writeFile(source, '')
  await assert.rejects(readTaskCommentFile(source), /非空文件/)
  assert.equal(commentAttachmentDownloadName('CON.txt'), 'attachment-CON.txt')
  assert.equal(commentAttachmentDownloadName('..\\报表.csv'), '.._报表.csv')
})
