import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProject } from '../out/team-server/team/project.js'
import { previewLinear } from '../src/main/linear.ts'
import { transferAdapters } from '../out/team-server/shared/transfer.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'

const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
const uuid = 'e2d469e2-aee9-4bd9-9ff0-231fbf286ffe'
const url = 'https://linear.app/acme/issue/ENG-1/example'
const ref = (id, value = url) => ({ provider: 'linear', id, ...(value === null ? {} : { url: value }) })
function fixture() {
  const project = emptyProject()
  project.configs.push(defaultProjectConfig('space'))
  const add = external => applyProject(project, scope, { type: 'task.import', spaceId: 'space', items: [{ title: 'Example', description: '', external }] })
  return { project, add }
}

test('exact Linear issue URL merges API UUID and CSV key in either order', () => {
  for (const [first, second] of [[ref(uuid), ref('ENG-1')], [ref('ENG-1'), ref(uuid)]]) {
    const { add, project } = fixture()
    assert.deepEqual(add(first), { imported: 1, skipped: 0 })
    assert.deepEqual(add(second), { imported: 0, skipped: 1 })
    assert.equal(project.tasks.length, 1)
    assert.deepEqual(project.tasks[0].external, first)
  }
})

test('does not infer identity from an ambiguous or mismatched link', () => {
  for (const reference of [ref('ENG-1', null), ref('ENG-1', 'https://linear.app/other/issue/ENG-1/example'), ref('ENG-1', 'https://linear.app/acme/issue/ENG-1/renamed'), ref('ENG-2'), ref('ENG-1', `${url}?ref=other`), ref('ENG-1', 'https://example.test/acme/issue/ENG-1/example'), ref('f2d469e2-aee9-4bd9-9ff0-231fbf286ffe')]) {
    const { add } = fixture()
    assert.equal(add(ref(uuid)).imported, 1)
    assert.equal(add(reference).imported, 1)
  }
})

test('same CSV identifiers from distinct known workspaces do not collide; unknown legacy IDs retain old behavior', () => {
  const { add } = fixture()
  assert.equal(add(ref('ENG-1')).imported, 1)
  assert.equal(add(ref('ENG-1', 'https://linear.app/other/issue/ENG-1/example')).imported, 1)
  assert.equal(add(ref('ENG-1', null)).skipped, 1)
})


test('actual API and CSV adapters retain a matching issue URL for either import order', async () => {
  const node = { id: uuid, identifier: 'ENG-1', title: 'Example', description: '', priority: 2, url, state: { type: 'started' } }
  const api = await previewLinear(null, 'fixture', async () => Response.json({ data: { issues: { nodes: [node], pageInfo: { hasNextPage: false } } } }))
  const csv = transferAdapters.find(adapter => adapter.id === 'linear').parse(`Identifier,Title,URL\nENG-1,Example,${url}`)
  assert.deepEqual(api.errors, []); assert.deepEqual(csv.errors, [])
  for (const [first, second] of [[api.items[0].external, csv.items[0].external], [csv.items[0].external, api.items[0].external]]) {
    const { add } = fixture()
    assert.equal(add(first).imported, 1)
    assert.equal(add(second).skipped, 1)
  }
})
