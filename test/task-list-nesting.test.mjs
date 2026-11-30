import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { taskListRows, taskMatchesDisplay } = await vite.ssrLoadModule('/src/renderer/src/task-display-data.ts')
const { defaultTaskDisplay } = await vite.ssrLoadModule('/src/shared/project.ts')

const parent = { id: 'parent', spaceId: 'space' }
const child = { id: 'child', parentId: parent.id, spaceId: 'space' }
const grandchild = { id: 'grandchild', parentId: child.id, spaceId: 'space' }
const sibling = { id: 'sibling', parentId: parent.id, spaceId: 'space' }
const tasks = [grandchild, sibling, parent, child]
const map = entries => new Map(entries.map(task => [task.id, task]))
const outline = result => result.rows.map(({ task, depth, context }) => [task.id, depth, !!context])

test('list nesting honors sorted siblings and can flatten rows without hiding children', () => {
  assert.deepEqual(outline(taskListRows(tasks, map(tasks), new Set())), [
    ['parent', 0, false], ['sibling', 1, false], ['child', 1, false], ['grandchild', 2, false],
  ])
  assert.deepEqual(outline(taskListRows(tasks, map(tasks), new Set(['parent']))), [['parent', 0, false]])
  assert.deepEqual(outline(taskListRows(tasks, map(tasks), new Set(['parent']), false)), tasks.map(task => [task.id, 0, false]))
  const flat = { ...defaultTaskDisplay('list'), nestSubtasks: false }
  assert.equal(taskMatchesDisplay(child, flat, {}, 0), true)
  assert.equal(taskMatchesDisplay(child, { ...flat, showSubtasks: false }, {}, 0), false)
})

test('grouped list keeps only authorized parent context and renders links with missing parents once', () => {
  assert.deepEqual(outline(taskListRows([sibling, child, grandchild], map(tasks), new Set())), [
    ['parent', 0, true], ['sibling', 1, false], ['child', 1, false], ['grandchild', 2, false],
  ])
  assert.deepEqual(outline(taskListRows([child, grandchild], map([child, grandchild]), new Set())), [
    ['child', 0, false], ['grandchild', 1, false],
  ])
  const otherSpace = { ...parent, spaceId: 'other' }
  assert.deepEqual(outline(taskListRows([child], map([child, otherSpace]), new Set())), [['child', 0, false]])
  const cycle = [{ ...parent, parentId: child.id }, child]
  assert.deepEqual(outline(taskListRows(cycle, map(cycle), new Set())), [['parent', 0, false], ['child', 1, false]])
})
