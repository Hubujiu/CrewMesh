import { channels } from '../../shared/application-api'
import type { AssistantApi, Snapshot } from '../../shared/application-api'

let cachedBridge: AssistantApi | undefined

async function rpc(channel: string, args: unknown[]): Promise<unknown> {
  const response = await fetch('/__bridge/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel, args }),
  })
  const payload = (await response.json()) as { ok: boolean; result?: unknown; error?: string }
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error ?? `开发桥接请求失败（HTTP ${response.status}）`)
  }
  return payload.result
}

function createBrowserBridge(): AssistantApi {
  const listeners = new Set<(snapshot: Snapshot) => void>()
  let socket: WebSocket | undefined
  let reconnectTimer: number | undefined

  function connect(): void {
    if (socket || listeners.size === 0) return
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(`${protocol}//${window.location.host}/__bridge/ws`)
    socket = ws
    ws.addEventListener('message', event => {
      try {
        const message = JSON.parse(String(event.data)) as { type?: string; snapshot?: Snapshot }
        if (message.type === 'snapshot' && message.snapshot) {
          for (const listener of listeners) listener(message.snapshot)
        }
      } catch {
        // Ignore malformed frames
      }
    })
    ws.addEventListener('close', () => {
      if (socket === ws) socket = undefined
      if (listeners.size > 0 && reconnectTimer === undefined) {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = undefined
          connect()
        }, 1200)
      }
    })
    ws.addEventListener('error', () => {
      ws.close()
    })
  }

  const channelMap = channels as Record<string, string>
  const overrides: Record<string, (...args: unknown[]) => unknown> = {
    onSnapshot: (listener: unknown) => {
      const fn = listener as (snapshot: Snapshot) => void
      listeners.add(fn)
      connect()
      return () => {
        listeners.delete(fn)
        if (listeners.size === 0) {
          if (reconnectTimer !== undefined) {
            window.clearTimeout(reconnectTimer)
            reconnectTimer = undefined
          }
          socket?.close()
          socket = undefined
        }
      }
    },
    onNotificationOpen: () => () => undefined,
    onWorkspaceDeepLink: () => () => undefined,
    setWindowTheme: () => Promise.resolve(),
  }

  return new Proxy({} as AssistantApi, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined
      if (Object.hasOwn(overrides, prop)) return overrides[prop]
      const channel = channelMap[prop]
      if (!channel) return undefined
      return (...args: unknown[]) => rpc(channel, args)
    },
  })
}

export function getAssistantApi(): AssistantApi | undefined {
  if (window.assistant) return window.assistant
  if (!import.meta.env.DEV) return undefined
  cachedBridge ??= createBrowserBridge()
  return cachedBridge
}
