import { useEffect, useMemo, useState } from 'react'
import type { WorkspaceView } from '../../shared/workspace'
import { triageClockCheckMs, triageQueueDeadlines, triageWakeDelay } from './triage-wake'

export function useTriageOverview({ project, spaces }: Pick<WorkspaceView, 'project' | 'spaces'>, taskViewOpen: boolean) {
  const queues = useMemo(() => triageQueueDeadlines(project, spaces), [project, spaces])
  const deadlines = useMemo(() => [...queues.values()].flat(), [queues])
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    let timeout: number | undefined
    function update() {
      window.clearTimeout(timeout)
      const current = Date.now()
      setNow(current)
      const delay = triageWakeDelay(deadlines, current) ?? (taskViewOpen ? triageClockCheckMs : undefined)
      timeout = delay === undefined ? undefined : window.setTimeout(update, delay)
    }
    function resume() { if (document.visibilityState === 'visible') update() }
    update()
    window.addEventListener('focus', update)
    window.addEventListener('pageshow', update)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('focus', update)
      window.removeEventListener('pageshow', update)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [deadlines, taskViewOpen])

  const counts = useMemo(() => new Map([...queues].map(([id, values]) =>
    [id, values.filter(deadline => deadline <= now).length] as const)), [queues, now])
  return { now, counts }
}
