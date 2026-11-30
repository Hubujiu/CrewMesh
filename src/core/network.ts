import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Agent, EnvHttpProxyAgent, ProxyAgent, Socks5ProxyAgent, fetch as undiciFetch } from 'undici'
import type { Dispatcher } from 'undici'
import { resolveMachineProxyRoute } from '../cli/machine-proxy.js'
import { migrateDesktopProxy } from './machine-proxy-storage.js'
import { validateNetworkProxy } from '../shared/network-proxy.js'
import type { NetworkProxySettings, NetworkProxyTest } from '../shared/network-proxy.js'
import { isLoopback } from '../main/desktop-network'

function desktopRoute(value: string): { mode: 'direct' } | { mode: 'proxy'; proxyUrl: string } | undefined {
  const schemes: Record<string, string> = { PROXY: 'http', HTTPS: 'https', SOCKS5: 'socks5' }
  for (const entry of value.split(';')) {
    const [type, address] = entry.trim().split(/\s+/)
    if (type === 'DIRECT') return { mode: 'direct' }
    if (!Object.hasOwn(schemes, type) || !address) continue
    try {
      const proxy = validateNetworkProxy({ mode: 'manual', proxyUrl: `${schemes[type]}://${address}` })
      return { mode: 'proxy', proxyUrl: proxy.proxyUrl! }
    } catch { /* The system can list more than one route. */ }
  }
}

export function createCoreNetwork(profile: string, systemProxy: (url: string) => Promise<string | undefined>) {
  const legacy = join(profile, 'network-proxy.json')
  const path = process.platform === 'win32' ? migrateDesktopProxy(legacy) : legacy
  const direct = new Agent()
  const environment = new EnvHttpProxyAgent()
  const dispatchers = new Map<string, Dispatcher>()
  let closing = false

  function get(): NetworkProxySettings {
    try { return validateNetworkProxy(JSON.parse(readFileSync(path, 'utf8'))) }
    catch { return { mode: 'system' } }
  }

  function set(input: unknown): NetworkProxySettings {
    const next = validateNetworkProxy(input)
    const pending = path + '.' + randomUUID()
    mkdirSync(dirname(path), { recursive: true })
    try {
      writeFileSync(pending, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
      renameSync(pending, path)
    } finally { rmSync(pending, { force: true }) }
    return next
  }

  async function route(target: string | URL, desktop: NetworkProxySettings) {
    let dispatcher: Dispatcher = direct
    let description = 'DIRECT'
    if (!isLoopback(target)) {
      const native = desktop.mode === 'system' ? await systemProxy(String(target)).then(value => value && desktopRoute(value)).catch(() => undefined) : undefined
      const route = native || await resolveMachineProxyRoute(target, { desktop, settings: { mode: 'desktop' } })
      if (route.mode === 'environment') {
        dispatcher = environment
        description = 'SYSTEM'
      }
      else if (route.mode === 'proxy') {
        const address = route.proxyUrl
        description = address
        dispatcher = dispatchers.get(address) ?? (address.startsWith('socks5:') ? new Socks5ProxyAgent(address) : new ProxyAgent(address))
        if (!dispatchers.has(address)) {
          if (dispatchers.size >= 32) {
            const first = dispatchers.keys().next().value!
            void dispatchers.get(first)?.destroy().catch(() => undefined)
            dispatchers.delete(first)
          }
          dispatchers.set(address, dispatcher)
        }
      }
    }
    return { dispatcher, description }
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (closing) throw new Error('本机核心正在关闭。')
    const target = typeof input === 'string' || input instanceof URL ? input : input.url
    const { dispatcher } = await route(target, get())
    return undiciFetch(input as Parameters<typeof undiciFetch>[0], { ...init, dispatcher } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>
  }
  return {
    fetch, get, set,
    async test(input: unknown): Promise<NetworkProxyTest> {
      const next = validateNetworkProxy(input)
      const url = 'https://api.github.com/'
      try {
        const { dispatcher, description } = await route(url, next)
        const response = await undiciFetch(url, { dispatcher, redirect: 'error', signal: AbortSignal.timeout(9000) })
        void response.body?.cancel().catch(() => undefined)
        return { ok: response.ok, route: description, message: response.ok ? '测试地址可连接。' : `测试地址返回 HTTP ${response.status}。` }
      } catch { return { ok: false, route: '', message: '无法通过该配置连接测试地址。' } }
    },
    async close() {
      closing = true
      await Promise.allSettled([direct, environment, ...dispatchers.values()].map(dispatcher => dispatcher.destroy()))
    },
  }
}
