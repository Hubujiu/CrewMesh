import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chordLabel, defaultShortcuts, pressedChord, readShortcuts, submitsMessage } from '../src/shared/shortcuts.ts'
import { onboarding } from '../out/team-server/shared/onboarding.js'

const event = (extra = {}) => ({ key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 13, ...extra })

test('sending shortcuts respect the current choice, input method and system modifiers', () => {
  assert.equal(submitsMessage(event(), 'enter'), true)
  assert.equal(submitsMessage(event({ shiftKey: true }), 'enter'), false)
  assert.equal(submitsMessage(event(), 'shift-enter'), false)
  assert.equal(submitsMessage(event({ shiftKey: true }), 'shift-enter'), true)
  for (const invalid of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    assert.equal(submitsMessage(event(invalid), 'enter'), false)
  }
})

test('custom commands keep platform modifiers, reject reserved keys, and recover conflicting saved mappings', () => {
  assert.deepEqual(pressedChord(event({ key: 'J', ctrlKey: true, shiftKey: true }), false), { key: 'j', shift: true, alt: false })
  assert.equal(pressedChord(event({ key: 'c', ctrlKey: true }), false), undefined)
  assert.equal(pressedChord(event({ key: 'k', ctrlKey: true }), true), undefined)
  assert.equal(pressedChord(event({ key: 'k', ctrlKey: true, altKey: true, getModifierState: name => name === 'AltGraph' }), false), undefined)
  assert.deepEqual(readShortcuts({ search: defaultShortcuts.find }), defaultShortcuts)
  assert.deepEqual(readShortcuts({ search: { key: 'u', shift: false, alt: false } }).search, { key: 'u', shift: false, alt: false })
  assert.equal(chordLabel(defaultShortcuts.moveTask, true), '⌘ + Shift + M')
})

test('adding a task branch shortcut preserves earlier custom bindings', () => {
  const used = defaultShortcuts.copyTaskBranch
  const old = { search: used, moveTask: { key: 'b', shift: true, alt: true }, find: { key: 'b', shift: false, alt: true } }
  assert.deepEqual(readShortcuts(old), { ...old, copyTaskBranch: { key: 'g', shift: true, alt: false } })
  const custom = { key: 'j', shift: false, alt: true }
  assert.deepEqual(readShortcuts({ ...old, copyTaskBranch: custom }), { ...old, copyTaskBranch: custom })
  assert.deepEqual(readShortcuts({ ...old, copyTaskBranch: used }).search, used)
})

test('guide points are derived from current visible task and configuration state', () => {
  const snapshot = { account: { current: { id: 'me' } }, codex: { state: 'unavailable' }, agents: [], conversations: [], workspace: {
    members: [{}], spaces: [{ id: 'home', role: 'admin' }], project: { tasks: [], configs: [], iterations: [], epics: [], savedViews: [] },
  } }
  const initial = onboarding(snapshot)
  assert.deepEqual(initial.groups.map(group => group.steps.length), [5, 5, 6, 8, 6, 6])
  assert.equal(initial.totalSteps, 36)
  assert.equal(initial.maxPoints, 560)
  assert.equal(initial.points, 15)
  snapshot.workspace.project.tasks.push({ id: 'task', spaceId: 'home', creatorId: 'me', status: 'todo', labels: [], relations: [], comments: [] })
  const next = onboarding(snapshot)
  assert.equal(next.points - initial.points, 25)
  assert.equal(next.completed - initial.completed, 1)
  assert.equal(next.maxPoints, initial.maxPoints)
  snapshot.workspace.project.tasks[0].archived = true
  assert.equal(onboarding(snapshot).points, initial.points)
})
