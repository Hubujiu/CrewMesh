import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { builtinModules } from 'node:module'
import { pathToFileURL } from 'node:url'
const dir = mkdtempSync(join(tmpdir(), 'crewmesh-triage-settings-'))
await build({ configFile: false, logLevel: 'silent', build: { target: 'node22', outDir: dir, lib: { entry: 'src/team/project.ts', formats: ['cjs'], fileName: () => 'project.cjs' }, rollupOptions: { external: builtinModules.flatMap(name => [name, 'node:' + name]) } } })
const { applyProject, createTask, projectConfig } = await import(pathToFileURL(join(dir, 'project.cjs')).href)
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const setup = () => {
  const project = { tasks: [], configs: [], epics: [], iterations: [], savedViews: [] }
  const scope = { actorId: 'a', actorName: 'A', spaces: [{ id: 's', key: 'S', role: 'admin', archived: false, memberIds: ['a', 'b'] }], usableAgent: () => false, canSeeAgent: () => false }
  return { project, scope }
}
test('requires priority when accepting or scheduling triage tasks', () => {
  const { project, scope } = setup()
  applyProject(project, scope, { type: 'project.triageSettings', spaceId: 's', enabled: true, requirePriority: true })
  const task = createTask(project, scope, 's', { title: 'Test', description: '', status: 'triage' })
  assert.throws(() => applyProject(project, scope, { type: 'task.triage', id: task.id, action: 'accept' }), /优先级/)
  assert.throws(() => applyProject(project, scope, { type: 'task.update', id: task.id, patch: { status: 'todo' } }), /优先级/)
  assert.throws(() => applyProject(project, scope, { type: 'task.update', id: task.id, patch: { status: 'done' } }), /优先级/)
  applyProject(project, scope, { type: 'task.triage', id: task.id, action: 'accept', accept: { priority: 'high' } })
  assert.equal(task.status, 'todo'); assert.equal(task.priority, 'high')
})
test('assigns new triage tasks by ordered rules and validates settings permissions', () => {
  const { project, scope } = setup()
  applyProject(project, scope, { type: 'project.triageSettings', spaceId: 's', enabled: true, assigneeId: 'a', ruleAdd: { id: 'r1', contains: 'urgent', assigneeId: 'b' } })
  applyProject(project, scope, { type: 'project.triageSettings', spaceId: 's', ruleAdd: { id: 'r2', contains: 'other', assigneeId: 'a' } })
  assert.equal(projectConfig(project, 's').triageRules.length, 2)
  applyProject(project, scope, { type: 'project.triageSettings', spaceId: 's', ruleDelete: 'r2' })
  assert.equal(projectConfig(project, 's').triageRules.length, 1)
  const matched = createTask(project, scope, 's', { title: 'URGENT problem', description: '', status: 'triage' })
  const other = createTask(project, scope, 's', { title: 'Other', description: '', status: 'triage' })
  assert.equal(matched.assignee.id, 'b'); assert.equal(other.assignee.id, 'a')
  assert.throws(() => applyProject(project, scope, { type: 'project.triageSettings', spaceId: 's', assigneeId: 'outsider' }), /成员/)
  const guest = { ...scope, spaces: [{ ...scope.spaces[0], role: 'guest' }] }
  assert.throws(() => applyProject(project, guest, { type: 'project.triageSettings', spaceId: 's', enabled: false }))
  assert.throws(() => createTask(project, guest, 's', { title: 'Guest', description: '' }))
  assert.equal(projectConfig(project, 's').triageEnabled, true)
})

test('guest can submit only scoped title and description into enabled triage', () => {
  const { project, scope } = setup()
  const guest = { ...scope, actorId: 'b', actorName: 'Guest', spaces: [{ ...scope.spaces[0], role: 'guest' }] }
  const input = { type: 'task.submitForTriage', spaceId: 's', title: 'Guest request', description: 'Details' }
  assert.throws(() => applyProject(project, guest, input), /提交/)
  applyProject(project, scope, { type: 'project.triageSettings', spaceId: 's', enabled: true, requirePriority: true, assigneeId: 'a' })
  assert.throws(() => applyProject(project, guest, { ...input, priority: 'high' }), /提交数据/)
  assert.throws(() => applyProject(project, guest, { ...input, spaceId: 'other' }))
  assert.throws(() => applyProject(project, scope, input))
  const result = applyProject(project, guest, input), task = project.tasks.find(value => value.id === result.id)
  assert.equal(task.creatorId, 'b'); assert.equal(task.status, 'triage'); assert.equal(task.priority, 'none'); assert.equal(task.assignee.id, 'a')
  assert.throws(() => applyProject(project, guest, { type: 'task.update', id: task.id, patch: { title: 'Changed' } }))
  assert.throws(() => applyProject(project, scope, { type: 'task.triage', id: task.id, action: 'accept' }), /优先级/)
})
