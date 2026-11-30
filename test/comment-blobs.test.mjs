import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CommentBlobStore } from '../out/team-server/team/comment-blobs.js'

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-blob-store-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}
function blobFile(root, id) {
  const find = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, entry.name); if (entry.isDirectory()) { const found = find(path); if (found) return found } else if (entry.name === `${id}.blob`) return path } }
  return find(root)
}

test('separate workspace files in the same directory never collect one another’s blobs', t => {
  const root = fixture(t), first = new CommentBlobStore(root, 'first.json'), second = new CommentBlobStore(root, 'second.json')
  const a = first.create(Uint8Array.of(1)), b = second.create(Uint8Array.of(2))
  const path = blobFile(root, b); utimesSync(path, new Date(0), new Date(0))
  first.cleanUnreferenced(new Set([a]), Date.now())
  assert.deepEqual(Uint8Array.from(second.read(b, 1)), Uint8Array.of(2))
})

test('bounded cleanup resumes beyond 256 referenced objects and reaches later orphans', t => {
  const root = fixture(t), blobs = new CommentBlobStore(root, 'workspace.json')
  const ids = Array.from({ length: 300 }, () => blobs.create(Uint8Array.of(1)))
  const path = blobFile(root, ids[0]), directory = join(path, '..'), orphan = randomUUID()
  writeFileSync(join(directory, `${orphan}.blob`), Uint8Array.of(9)); utimesSync(join(directory, `${orphan}.blob`), new Date(0), new Date(0))
  for (let i = 0; i < 5; i++) blobs.cleanUnreferenced(new Set(ids), Date.now())
  assert.throws(() => blobs.read(orphan, 1))
  assert.deepEqual(Uint8Array.from(blobs.read(ids[0], 1)), Uint8Array.of(1))
})

test('changed blob length is rejected rather than returned', t => {
  const root = fixture(t), blobs = new CommentBlobStore(root, 'workspace.json'), id = blobs.create(Uint8Array.of(1, 2))
  appendFileSync(blobFile(root, id), Uint8Array.of(3))
  assert.throws(() => blobs.read(id, 2))
})
