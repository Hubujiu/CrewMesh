import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyOperations, operationsCommand } from '../out/team-server/team/operations.js'
const access = { actor: 'owner', space: () => ({ write: true, admin: true }), agent: () => ({ available: true, scopedPublic: true }), crewMember: () => true }
test('crew instructions update only that field, reject stale and preserve permissions', () => {
 const data = emptyOperations(), settings = { name: 'Crew', description: 'Description', instructions: 'Before', leadId: 'agent', agentIds: ['agent'], visibility: 'private' }
 const id = operationsCommand(data, access, { type: 'crew.save', spaceId: 's', settings }).id
 const crew = data.crews[0]; crew.description = 'Changed concurrently'
 operationsCommand(data, access, { type: 'crew.instructions', id, expectedInstructions: 'Before', instructions: '  After  ' })
 assert.equal(crew.instructions, 'After'); assert.equal(crew.description, 'Changed concurrently'); assert.deepEqual(crew.agentIds, ['agent'])
 assert.throws(() => operationsCommand(data, access, { type: 'crew.instructions', id, expectedInstructions: 'Before', instructions: 'Stale' }))
 assert.throws(() => operationsCommand(data, { ...access, actor: 'other', space: () => ({ write: true, admin: false }) }, { type: 'crew.instructions', id, expectedInstructions: 'After', instructions: 'No' }))
 assert.throws(() => operationsCommand(data, access, { type: 'crew.instructions', id, expectedInstructions: 'After', instructions: 'a'.repeat(8001) }))
 assert.equal(crew.instructions, 'After')
 operationsCommand(data, access, { type: 'crew.archive', id, archived: true })
 assert.throws(() => operationsCommand(data, access, { type: 'crew.instructions', id, expectedInstructions: 'After', instructions: '' }))
 assert.equal(crew.instructions, 'After')
})
