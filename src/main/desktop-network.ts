import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { validateNetworkProxy } from '../shared/network-proxy'
import type { NetworkProxySettings, NetworkProxyTest } from '../shared/network-proxy'
export { validateNetworkProxy } from '../shared/network-proxy'

export type SessionLike = { setProxy(config: { mode: 'system' | 'direct' | 'fixed_servers'; proxyRules?: string; proxyBypassRules?: string }): Promise<void>; resolveProxy(url: string): Promise<string>; fetch(input: string | Request, init?: RequestInit): Promise<Response>; closeAllConnections(): Promise<void> }
type CreateSession = (partition: string) => SessionLike
export type DesktopRedirectProbe = (url: string, signal: AbortSignal) => Promise<Response>
type InspectRedirect = (session: SessionLike, url: string, signal: AbortSignal) => Promise<Response>
const testUrl = 'https://api.github.com/'

function proxyConfig(value: NetworkProxySettings) {
  return value.mode === 'manual' ? { mode: 'fixed_servers' as const, proxyRules: value.proxyUrl!, proxyBypassRules: '<local>,127.0.0.0/8,[::1]' } : { mode: value.mode }
}
export function isLoopback(input: string | URL | Request): boolean {
  let hostname: string
  try { hostname = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url).hostname.toLowerCase() } catch { return false }
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]') return true
  return isIP(hostname) === 4 && Number(hostname.split('.')[0]) === 127
}
export class DesktopNetwork {
  private active?: SessionLike
  private direct?: SessionLike
  private settings: NetworkProxySettings = { mode: 'system' }
  private readonly path: string
  private readonly create: CreateSession
  constructor(path: string, create: CreateSession, private readonly inspectRedirect?: InspectRedirect) { this.path = path; this.create = create }
  async initialize() {
    let settings: NetworkProxySettings = { mode: 'system' }
    try { settings = validateNetworkProxy(JSON.parse(readFileSync(this.path, 'utf8'))) } catch { /* Earlier installs and corrupt preferences use system. */ }
    const direct = this.create(`network-direct-${randomUUID()}`)
    await direct.setProxy({ mode: 'direct' })
    const active = this.create(`network-active-${randomUUID()}`)
    await active.setProxy(proxyConfig(settings))
    this.direct = direct; this.active = active; this.settings = settings
  }
  get(): NetworkProxySettings { return { ...this.settings } }
  async set(input: unknown): Promise<NetworkProxySettings> {
    const next = validateNetworkProxy(input)
    const candidate = this.create(`network-active-${randomUUID()}`)
    await candidate.setProxy(proxyConfig(next))
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(`${this.path}.tmp`, JSON.stringify(next), { mode: 0o600 })
    renameSync(`${this.path}.tmp`, this.path)
    this.active = candidate; this.settings = next
    return this.get()
  }
  readonly fetch: typeof fetch = async (input, init) => {
    const target = typeof input === 'string' || input instanceof URL ? input : input as Request
    const chosen = isLoopback(target) ? this.direct : this.active
    if (!chosen) throw new Error('网络尚未初始化。')
    return chosen.fetch(input instanceof URL ? input.href : input as string | Request, init) as Promise<Response>
  }
  readonly probeRedirect: DesktopRedirectProbe = async (url, signal) => {
    const chosen = isLoopback(url) ? this.direct : this.active
    if (!chosen) throw new Error('网络尚未初始化。')
    if (this.inspectRedirect) return this.inspectRedirect(chosen, url, signal)
    return chosen.fetch(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal })
  }
  async test(input: unknown): Promise<NetworkProxyTest> {
    const candidate = validateNetworkProxy(input)
    const isolated = this.create(`network-test-${randomUUID()}`)
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timed = async () => {
        await isolated.setProxy(proxyConfig(candidate))
        if (controller.signal.aborted) throw new Error('timeout')
        const route = await isolated.resolveProxy(testUrl)
        if (controller.signal.aborted) throw new Error('timeout')
        const response = await isolated.fetch(testUrl, { method: 'GET', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json' } })
        void response.body?.cancel().catch(() => undefined)
        return response.ok ? { ok: true, route, message: '测试地址可连接。' } : { ok: false, route, message: `测试地址返回 HTTP ${response.status}。` }
      }
      return await Promise.race([timed(), new Promise<NetworkProxyTest>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')) }, 9000); timer.unref() })])
    } catch { return { ok: false, route: '', message: '无法通过该配置连接测试地址。' } }
    finally { if (timer) clearTimeout(timer); controller.abort(); void isolated.closeAllConnections().catch(() => undefined) }
  }
}
