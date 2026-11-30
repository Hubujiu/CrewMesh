import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProject } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'
const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'a', key: 'A', role: 'admin', archived: false, memberIds: ['owner'] }, { id: 'b', key: 'B', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
function fixture() {
 const project = emptyProject(); project.configs.push(defaultProjectConfig('a'), defaultProjectConfig('b'))
 const create = (title, parentId) => applyProject(project, scope, { type: 'task.create', spaceId: 'a', input: { title, description: '', ...(parentId ? { parentId } : {}) } }).id
 const parent = create('Parent'), child = create('Child', parent), sibling = create('Sibling')
 const get = id => project.tasks.find(task => task.id === id)
 return { project, parent, child, sibling, get }
}
test('bulk move deduplicates selected subtrees and validates every descendant revision', () => {
 const f = fixture(), { project, parent, child, sibling, get } = f
 const versions = { [parent]: get(parent).updatedAt, [child]: get(child).updatedAt, [sibling]: get(sibling).updatedAt }
 const command = { type: 'task.bulkMoveSpace', ids: [parent, child, sibling], spaceId: 'b', expectedUpdatedAt: versions }
 const before = structuredClone(project)
 assert.throws(() => applyProject(project, scope, { ...command, expectedUpdatedAt: { ...versions, [child]: 0 } }))
 assert.deepEqual(project, before)
 assert.throws(() => applyProject(project, { ...scope, spaces: scope.spaces.map(space => space.id === 'b' ? { ...space, role: 'guest' } : space) }, command))
 assert.deepEqual(project, before)
 applyProject(project, scope, command)
 assert.equal(get(parent).spaceId, 'b'); assert.equal(get(child).spaceId, 'b'); assert.equal(get(child).parentId, parent)
 assert.equal(get(sibling).spaceId, 'b'); assert.match(get(parent).key, /^B-\d+$/); assert.equal(get(parent).typeId, 'task')
 assert.equal(new Set([get(parent).key, get(child).key, get(sibling).key]).size, 3)
})
test('a selected child detaches its unselected parent; new or deleted descendants reject the batch', () => {
 const f = fixture(), { project, parent, child, get } = f
 const version = { [child]: get(child).updatedAt }
 get(child).deletedAt = 4
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkMoveSpace', ids: [parent], spaceId: 'b', expectedUpdatedAt: { [parent]: get(parent).updatedAt, ...version } }))
 delete get(child).deletedAt
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkMoveSpace', ids: [parent], spaceId: 'b', expectedUpdatedAt: { [parent]: get(parent).updatedAt } }))
 applyProject(project, scope, { type: 'task.bulkMoveSpace', ids: [child], spaceId: 'b', expectedUpdatedAt: version })
 assert.equal(get(child).parentId, undefined); assert.equal(get(parent).spaceId, 'a')
})
test('bulk removal handles mixed selection without touching unlabelled tasks', () => {
 const f = fixture(), { project, parent, sibling, get } = f
 const label = applyProject(project, scope, { type: 'project.label', spaceId: 'a', name: 'Label' }).id
 applyProject(project, scope, { type: 'task.update', id: parent, patch: { labels: [label] } })
 const other = structuredClone(get(sibling)), versions = { [parent]: get(parent).updatedAt, [sibling]: get(sibling).updatedAt }
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkUpdate', ids: [parent, sibling], patch: { removeLabel: label, addLabel: label } }))
 applyProject(project, scope, { type: 'task.bulkUpdate', ids: [parent, sibling], expectedUpdatedAt: versions, patch: { removeLabel: label } })
 assert.deepEqual(get(parent).labels, []); assert.deepEqual(get(sibling), other)
 assert.throws(() => applyProject(project, scope, { type: 'task.bulkUpdate', ids: [parent], patch: { removeLabel: 'missing' } }))
})
