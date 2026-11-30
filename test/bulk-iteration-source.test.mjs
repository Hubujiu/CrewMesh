import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { applyProject } = await vite.ssrLoadModule('/src/team/project.ts')
const { emptyProject, defaultProjectConfig } = await vite.ssrLoadModule('/src/shared/project.ts')
const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'a', key: 'A', role: 'admin', archived: false, memberIds: ['owner'] }, { id: 'b', key: 'B', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
test('bulk iteration enforces revisions, space and task access before any change', () => {
 const project = emptyProject(); project.configs.push(defaultProjectConfig('a'), defaultProjectConfig('b'))
 const iteration = applyProject(project, scope, { type: 'iteration.save', spaceId: 'a', name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-01-14' }).id
 const create = (spaceId, title) => applyProject(project, scope, { type: 'task.create', spaceId, input: { title, description: '' } }).id
 const a = create('a', 'A'), b = create('a', 'B'), foreign = create('b', 'Other'), get = id => project.tasks.find(task => task.id === id)
 const expectedUpdatedAt = { [a]: get(a).updatedAt, [b]: get(b).updatedAt }
 const before = structuredClone(project)
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkUpdate', ids: [a, b], expectedUpdatedAt: { ...expectedUpdatedAt, [b]: 0 }, patch: { iterationId: iteration } }))
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkUpdate', ids: [a, foreign], patch: { iterationId: iteration } }))
 get(b).deletedAt = 1; const trashed = structuredClone(project)
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkUpdate', ids: [a, b], patch: { iterationId: iteration } }))
 assert.deepEqual(project, trashed); delete get(b).deletedAt
 assert.throws(() => applyProject(project, { ...scope, spaces: scope.spaces.map(space => ({ ...space, role: 'guest' })) }, { type: 'task.bulkUpdate', ids: [a, b], patch: { iterationId: iteration } }))
 get(b).archived = true; const archived = structuredClone(project)
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkUpdate', ids: [a, b], patch: { iterationId: iteration } }))
 assert.deepEqual(project, archived); get(b).archived = false; assert.deepEqual(project, before)
 applyProject(project, scope, { type: 'task.bulkUpdate', ids: [a, b], expectedUpdatedAt, patch: { iterationId: iteration } })
 assert.equal(get(a).iterationId, iteration); assert.equal(get(b).iterationId, iteration)
 applyProject(project, scope, { type: 'task.bulkUpdate', ids: [a, b], patch: { iterationId: null } })
 assert.equal(get(a).iterationId, undefined); assert.equal(get(b).iterationId, undefined)
})
