import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyOperations, operationsCommand, operationsView, prepareOperation, queueAutomationWebhook, recordTaskStatus } from '../out/team-server/team/operations.js'

const settings = { builtInAssistant: true, name: '空间复盘', prompt: '根据空间资料汇总进展。', trigger: { type: 'manual' } }
const access = {
  actor: 'owner', space: id => id === 'space' ? { write: true } : undefined,
  agent: () => undefined, chat: () => undefined, taskInSpace: (id, space) => id === 'task' && space === 'space',
}
const createdAt = Date.UTC(2026, 10, 22, 8)
const now = Date.UTC(2026, 10, 22, 10)

test('the built-in assistant cannot be configured as an automation', () => {
  const data = emptyOperations()
  assert.throws(() => operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, now), /仅用于交互式使用指导/)
  assert.deepEqual(data.automations, [])
})

test('saved assistant rules remain visible for cleanup and cannot dispatch', () => {
  const data = emptyOperations()
  const rule = {
    ...settings, id: 'legacy-rule', spaceId: 'space', ownerId: 'owner', enabled: true, since: createdAt,
    triggers: [{ type: 'daily', time: '09:00', zone: 'UTC' }, { type: 'task-status', status: 'done' }, { type: 'webhook' }],
  }
  data.automations.push(rule)
  recordTaskStatus(data, 'space', 'task', '已完成任务', 'done')
  assert.deepEqual(data.events, [])
  assert.equal(queueAutomationWebhook(data, access, rule.id), 'unavailable')
  const view = operationsView(data, access, now)
  assert.equal(view.automations[0].id, rule.id)
  assert.equal(view.pending, undefined)
  assert.throws(() => prepareOperation(data, access, { type: 'automation', id: rule.id }, undefined, '', now, 'space'), /执行者不可用/)
  operationsCommand(data, access, { type: 'automation.enabled', id: rule.id, enabled: false }, now)
  assert.throws(() => operationsCommand(data, access, { type: 'automation.enabled', id: rule.id, enabled: true }, now), /仅用于交互式使用指导/)
  operationsCommand(data, access, { type: 'automation.delete', id: rule.id }, now)
  assert.deepEqual(data.automations, [])
})
