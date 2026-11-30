import type { ServerResponse } from 'node:http'
import type { EventProjection } from '../shared/team-events.js'

export function streamTeamEvents<T>(
  response: ServerResponse,
  observe: (changed: () => void) => () => void,
  project: () => EventProjection<T>,
) {
  const initial = project()
  let previous: string | undefined
  let wake: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const unsubscribe = observe(refresh)
  const keepAlive = setInterval(() => send(': keep-alive\n\n'), 15_000)
  keepAlive.unref()

  response.once('close', stop)
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  response.flushHeaders()
  publish(initial)

  function stop() {
    if (stopped) return
    stopped = true
    unsubscribe()
    clearTimeout(wake)
    clearInterval(keepAlive)
  }

  function send(frame: string) {
    if (!stopped && !response.write(frame)) {
      stop()
      response.destroy()
    }
  }

  function refresh() {
    if (stopped) return
    try { publish(project()) } catch {
      stop()
      response.end()
    }
  }

  function publish(projection: EventProjection<T>) {
    clearTimeout(wake)
    const serialized = JSON.stringify(projection.value)
    if (serialized !== previous) {
      previous = serialized
      send('data: ' + serialized + '\n\n')
    }
    if (!stopped && projection.nextAt !== undefined) {
      wake = setTimeout(refresh, Math.max(1, Math.min(2_147_483_647, projection.nextAt - Date.now())))
      wake.unref()
    }
  }
}
