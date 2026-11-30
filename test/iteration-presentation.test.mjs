import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, watch: null, ws: false } })
after(() => vite.close())
const { IterationProgressChart } = await vite.ssrLoadModule('/src/renderer/src/IterationProgressChart.tsx')
const { iterationScheduleFrom } = await vite.ssrLoadModule('/src/shared/project.ts')

test('unscheduled iterations show observed progress without a reference schedule', () => {
  const iteration = {
    id: 'iteration', spaceId: 'space', name: 'Plan', description: '', status: 'planned',
    startDate: '', endDate: '',
    progressHistory: [
      { date: '2026-03-08', scope: 1, started: 0, done: 0 },
      { date: '2026-03-10', scope: 1, started: 1, done: 0 },
    ],
  }
  const markup = renderToStaticMarkup(createElement(IterationProgressChart, { iteration, supported: true }))
  assert.match(markup, /设定迭代日期后将显示参考计划/)
  assert.match(markup, /2026-03-10/)
  assert.match(markup, /data-series="scope"/)
  assert.doesNotMatch(markup, /NaN|Invalid Date|data-series="plan"/)

  const schedule = iterationScheduleFrom('2026-03-07', 2)
  assert.deepEqual(schedule, { startDate: '2026-03-07', endDate: '2026-03-20' })
  const scheduledMarkup = renderToStaticMarkup(createElement(IterationProgressChart, {
    iteration: { ...iteration, ...schedule }, supported: true,
  }))
  assert.match(scheduledMarkup, /data-series="plan"/)
})
