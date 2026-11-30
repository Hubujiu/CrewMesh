export const machineEventsPath = '/api/machines/events'
export const executionEventsPath = '/api/workspace/execution-events'

export interface MachineQueueEvent {
  ordinary?: string
  workflow?: string
  running?: string
}

export interface ExecutionEvent {
  revision: string
}

export interface EventProjection<T> {
  value: T
  nextAt?: number
}

export async function readTeamEvents(
  response: Response,
  receive: (value: unknown) => void,
  signal: AbortSignal,
) {
  if (!response.body || response.headers.get('content-type')?.split(';')[0].trim() !== 'text/event-stream') {
    throw new Error('团队服务未提供有效的事件流。')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = ''
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    while (!signal.aborted) {
      const chunk = await reader.read()
      if (chunk.done) break
      pending += decoder.decode(chunk.value, { stream: true })
      let boundary: number
      while ((boundary = pending.indexOf('\n\n')) !== -1) {
        if (boundary > 16_384) throw new Error('团队事件过大。')
        const frame = pending.slice(0, boundary)
        pending = pending.slice(boundary + 2)
        if (frame.startsWith('data: ')) receive(JSON.parse(frame.slice(6)) as unknown)
      }
      if (pending.length > 16_384) throw new Error('团队事件过大。')
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
