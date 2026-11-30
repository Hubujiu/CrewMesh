import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { emptyOperations, operationsCommand, recordTaskComment } = await vite.ssrLoadModule('/src/team/operations.ts')
const access = { actor: 'owner', space: () => ({ write: true, admin: true }), agent: () => ({ available: true, scopedPublic: true }), taskInSpace: () => true, acceptsStatus: () => true, validTaskFilter: () => true }
test('legacy single trigger and reordered filter keys are semantic no-ops', () => {
 const data = emptyOperations(), trigger = { type: 'task-comment', filter: { priority: 'high', typeId: 'task' } }
 const settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger }
 const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
 const rule = data.automations[0]; delete rule.triggers; delete rule.execution; delete rule.notifications
 recordTaskComment(data, 'space', 'task', 'Task', 'comment', 'Hello', { typeId: 'task', priority: 'high', labels: [] })
 assert.equal(data.events.length, 1)
 operationsCommand(data, access, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, trigger: { type: 'task-comment', filter: { typeId: 'task', priority: 'high' } } } }, 2)
 assert.equal(rule.since, 1); assert.equal(data.events.length, 1)
 operationsCommand(data, access, { type: 'automation.enabled', id, enabled: false }, 3)
 const since = rule.since
 operationsCommand(data, access, { type: 'automation.enabled', id, enabled: false }, 4)
 assert.equal(rule.since, since); assert.equal(data.events.length, 0)
})
