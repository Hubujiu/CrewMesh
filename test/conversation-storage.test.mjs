import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyConversationStorage, inspectConversationStorage } from '../src/main/conversation-storage.ts'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-conversation-storage-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'source')
  const parent = join(root, '另一个目录')
  await Promise.all([mkdir(source), mkdir(parent)])
  const target = join(parent, 'CrewMesh-test')
  const signal = new AbortController().signal
  return { source, parent, target, signal }
}

test('conversation storage counts its own files and copies a verified tree while retaining the source', async t => {
  const { source, parent, target, signal } = await fixture(t)
  const content = Buffer.from([1, 4, 255, 0, 12])
  await mkdir(join(source, '成果', 'empty'), { recursive: true })
  await writeFile(join(source, '成果', '文档.bin'), content)
  await writeFile(join(source, '.review'), 'done')
  const preview = await inspectConversationStorage(source)
  assert.deepEqual(preview.usage, { bytes: 9, fileCount: 2, incomplete: false })
  let authorized = false
  await copyConversationStorage(source, target, preview.fingerprint, signal, async () => { authorized = true })
  assert.equal(authorized, true)
  assert.deepEqual(await readFile(join(target, '成果', '文档.bin')), content)
  assert.deepEqual(await readFile(join(source, '成果', '文档.bin')), content)
  assert.deepEqual(await readdir(join(target, '成果', 'empty')), [])
  assert.deepEqual((await inspectConversationStorage(target)).usage, preview.usage)
  assert.deepEqual(await readdir(parent), ['CrewMesh-test'])
})

test('conversation storage ignores linked trees and rejects an edited or unsafe migration source', async t => {
  const { source, parent, target, signal } = await fixture(t)
  const document = join(source, 'note')
  await writeFile(document, 'original')
  const preview = await inspectConversationStorage(source)
  await writeFile(document, 'changed content')
  await assert.rejects(copyConversationStorage(source, target, preview.fingerprint, signal, async () => {}), /已更改/)
  await writeFile(join(parent, 'private'), 'content outside the chat')
  await symlink(parent, join(source, 'linked'), 'junction')
  const linked = await inspectConversationStorage(source)
  assert.deepEqual(linked.usage, { bytes: 15, fileCount: 1, incomplete: true })
  await assert.rejects(copyConversationStorage(source, target, linked.fingerprint, signal, async () => {}), /已更改/)
  assert.deepEqual(await readdir(parent), ['private'])
})

test('conversation storage discards a staged copy on revocation or an occupied destination', async t => {
  const { source, parent, target, signal } = await fixture(t)
  await writeFile(join(source, 'note'), 'still here')
  const preview = await inspectConversationStorage(source)
  await assert.rejects(copyConversationStorage(source, target, preview.fingerprint, signal, async () => {
    throw new Error('Permission revoked')
  }), /Permission revoked/)
  assert.deepEqual(await readdir(parent), [])
  await assert.rejects(copyConversationStorage(source, target, preview.fingerprint, signal, async () => {
    await mkdir(target)
    await writeFile(join(target, 'owner-file'), 'retain this file')
  }), /目标工作目录已存在/)
  assert.deepEqual(await readdir(parent), ['CrewMesh-test'])
  assert.deepEqual(await readdir(target), ['owner-file'])
  assert.equal(await readFile(join(source, 'note'), 'utf8'), 'still here')
})
