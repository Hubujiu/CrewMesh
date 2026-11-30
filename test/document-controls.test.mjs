import assert from 'node:assert/strict'
import test from 'node:test'
import { documentCommand } from '../out/team-server/team/documents.js'

test('Markdown children stay in their library and moves preserve subtrees', () => {
  const records = []
  const access = { actor: 'a', organizationId: 'org', space: id => id === 'team' ? { role: 'member', archived: false } : undefined, taskInSpace: () => false }
  const run = command => documentCommand(records, access, command)
  const root = run({ type: 'document.create', spaceId: 'team', format: 'markdown', title: 'Root', content: '# text' }).id
  const folder = run({ type: 'document.create', spaceId: 'team', parentId: root, format: 'folder', title: 'Folder', content: '' }).id
  const csv = run({ type: 'document.create', spaceId: 'team', parentId: folder, format: 'csv', title: 'Data', content: 'a,b' }).id
  const text = run({ type: 'document.create', spaceId: 'team', parentId: root, format: 'text', title: 'Text', content: 'keep' }).id
  assert.throws(() => run({ type: 'document.move', id: root, parentId: folder }))
  assert.throws(() => run({ type: 'document.move', id: root, parentId: text }))
  assert.throws(() => run({ type: 'document.create', format: 'text', parentId: root, title: 'Cross', content: '' }))
  assert.throws(() => run({ type: 'document.delete', id: root }))
  run({ type: 'document.move', id: folder })
  assert.equal(records.find(r => r.id === csv).parentId, folder)
  assert.equal(run({ type: 'document.open', id: csv }).document.content, 'a,b')
  assert.equal(run({ type: 'document.open', id: text }).document.content, 'keep')
})

test('CSV presentation is versioned without altering content and protects stale saves', () => {
  const records = []
  const access = { actor: 'a', organizationId: 'org', space: () => undefined, taskInSpace: () => false }
  const run = command => documentCommand(records, access, command)
  const created = run({ type: 'document.create', format: 'csv', title: 'Legacy', content: 'a,b\n1,2' }).document
  assert.equal(created.csvPresentation, undefined)
  const presentation = { version: 1, cells: { '1:0': { bold: true, align: 'right' } } }
  const saved = run({ type: 'document.save', id: created.id, revision: created.revision, title: created.title, content: created.content, csvPresentation: presentation }).document
  assert.equal(saved.revision, 2)
  assert.equal(saved.content, 'a,b\n1,2')
  assert.deepEqual(run({ type: 'document.open', id: saved.id }).document.csvPresentation, presentation)
  assert.throws(() => run({ type: 'document.save', id: saved.id, revision: 1, title: saved.title, content: saved.content, csvPresentation: presentation }))
  assert.throws(() => run({ type: 'document.save', id: saved.id, revision: 2, title: saved.title, content: 'changed' }))
  const restored = run({ type: 'document.restore', id: saved.id, revision: 2, from: 1 }).document
  assert.equal(restored.csvPresentation, undefined)
  const back = run({ type: 'document.restore', id: saved.id, revision: restored.revision, from: 2 }).document
  assert.deepEqual(back.csvPresentation, presentation)
  assert.throws(() => run({ type: 'document.save', id: saved.id, revision: back.revision, title: back.title, content: back.content, csvPresentation: { version: 1, cells: { '999:0': { bold: true } } } }))
})

test('folder import preserves hierarchy and is atomic for invalid input or permissions', () => {
  const records = []
  const access = { actor: 'a', organizationId: 'org', space: id => id === 'team' ? { role: 'member', archived: false } : undefined, taskInSpace: () => false }
  const run = command => documentCommand(records, access, command)
  const parent = run({ type: 'document.create', spaceId: 'team', format: 'markdown', title: 'Parent', content: '' }).id
  const result = run({ type: 'document.importTree', spaceId: 'team', parentId: parent, files: [
    { path: 'Project/readme.md', content: '# hello' }, { path: 'Project/data/table.csv', content: 'a,b\n1,2' }, { path: 'Project/data/note.txt', content: 'text' },
  ] })
  const root = records.find(item => item.id === result.id)
  assert.equal(root.title, 'Project'); assert.equal(root.parentId, parent)
  const folder = records.find(item => item.parentId === root.id && item.title === 'data')
  assert.equal(folder.format, 'folder')
  assert.equal(records.find(item => item.parentId === folder.id && item.title === 'table.csv').versions[0].content, 'a,b\n1,2')
  const count = records.length
  for (const files of [
    [{ path: 'x/good.md', content: 'ok' }, { path: 'x/bad.csv', content: '"unterminated' }],
    [{ path: 'x/good.md', content: 'ok' }, { path: 'x/bad.exe', content: 'bad' }],
    [{ path: 'x/../bad.md', content: 'bad' }],
    [{ path: 'x/a.md', content: 'ok' }, { path: 'x/A.md', content: 'duplicate' }],
  ]) { assert.throws(() => run({ type: 'document.importTree', spaceId: 'team', parentId: parent, files })); assert.equal(records.length, count) }
  assert.throws(() => documentCommand(records, { ...access, actor: 'b', space: () => ({ role: 'guest', archived: false }) }, { type: 'document.importTree', spaceId: 'team', files: [{ path: 'x/a.md', content: 'ok' }] }))
  assert.equal(records.length, count)
})
