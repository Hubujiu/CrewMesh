import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProject } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'

const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }

function fixture() {
  const project = emptyProject()
  project.configs.push(defaultProjectConfig('space'))
  const imported = external => applyProject(project, scope, { type: 'task.import', spaceId: 'space', items: [{ title: 'Issue', description: '', external }] })
  return { project, imported }
}

test('Jira Cloud issue keys are scoped to their verified browse-link origin', () => {
  const { project, imported } = fixture()
  const reference = host => ({ provider: 'jira', id: 'PROJ-12', url: `https://${host}.atlassian.net/browse/PROJ-12` })
  assert.deepEqual(imported(reference('alpha')), { imported: 1, skipped: 0 })
  assert.deepEqual(imported(reference('alpha')), { imported: 0, skipped: 1 })
  assert.deepEqual(imported(reference('beta')), { imported: 1, skipped: 0 })
  assert.deepEqual(imported(reference('beta')), { imported: 0, skipped: 1 })
  assert.equal(project.tasks.length, 2)
})

test('unknown legacy provenance remains conservative without assigning a site', () => {
  for (const legacyUrl of [undefined, 'https://alpha.atlassian.net/browse/OTHER-1', 'https://example.com/browse/PROJ-12', 'https://alpha.atlassian.net/browse/PROJ-12?source=other']) {
    const { project, imported } = fixture()
    assert.equal(imported({ provider: 'jira', id: 'PROJ-12', ...(legacyUrl && { url: legacyUrl }) }).imported, 1)
    assert.equal(imported({ provider: 'jira', id: 'PROJ-12', url: 'https://beta.atlassian.net/browse/PROJ-12' }).skipped, 1)
    assert.equal(project.tasks[0].external.url, legacyUrl)
  }
})

test('other providers retain existing ID and GitHub URL deduplication', () => {
  const { imported } = fixture()
  assert.equal(imported({ provider: 'linear', id: 'same', url: 'https://example.com/one' }).imported, 1)
  assert.equal(imported({ provider: 'linear', id: 'same', url: 'https://example.com/two' }).skipped, 1)
  assert.equal(imported({ provider: 'github', id: 'old', url: 'https://github.com/acme/repo/issues/1' }).imported, 1)
  assert.equal(imported({ provider: 'github', id: 'new', url: 'https://github.com/acme/repo/issues/1' }).skipped, 1)
})

test('only the importer can be assigned from a Jira Cloud import and skipped duplicates preserve assignment', () => {
  const { project } = fixture()
  const reference = (key, site = 'acme.atlassian.net') => ({ provider: 'jira', id: key, url: `https://${site}/browse/${key}` })
  const item = (external, assignedToImporter) => ({ title: 'Issue', description: '', external, assignedToImporter })
  const importItems = (items, actingScope = scope) => applyProject(project, actingScope, { type: 'task.import', spaceId: 'space', items })
  const assigned = item(reference('PROJ-1'), true), unassigned = item(reference('PROJ-2'))
  assert.deepEqual(importItems([assigned, unassigned]), { imported: 2, skipped: 0 })
  assert.deepEqual(project.tasks[0].assignee, { kind: 'member', id: 'owner' })
  assert.equal(project.tasks[1].assignee, undefined)
  const secondMember = { ...scope, actorId: 'second', spaces: [{ ...scope.spaces[0], memberIds: ['owner', 'second'] }] }
  assert.deepEqual(importItems([assigned], secondMember), { imported: 0, skipped: 1 })
  assert.deepEqual(project.tasks[0].assignee, { kind: 'member', id: 'owner' })
  assert.throws(() => importItems([item(reference('PROJ-3', 'example.test'), true)]), /导入处理人/)
  assert.throws(() => importItems([item(reference('PROJ-3'), { kind: 'member', id: 'second' })]), /导入处理人/)
  assert.throws(() => importItems([item(reference('PROJ-3'), true)], { ...scope, spaces: [{ ...scope.spaces[0], role: 'guest' }] }))
  assert.equal(project.tasks.length, 2)
})
