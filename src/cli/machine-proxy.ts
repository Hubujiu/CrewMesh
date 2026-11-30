import { isIP } from 'node:net'
import { join } from 'node:path'
import spawn from 'cross-spawn'
import { Agent, EnvHttpProxyAgent, ProxyAgent, fetch as undiciFetch } from 'undici'
import { readMachineProxy, resolveMachineProxy } from '../core/machine-proxy-storage.js'

type Snapshot = ReturnType<typeof readMachineProxy>
type Route = { mode: 'direct' | 'environment' } | { mode: 'proxy'; proxyUrl: string }
type SystemLookup = (url: URL) => Promise<string | undefined> | string | undefined
const cache = new Map<string, { until: number; value?: string }>()

function proxyAddress(input: string): string {
  let url: URL
  try { url = new URL(input) } catch { throw new Error('代理地址无效，请检查机器代理设置。') }
  if (!/^(https?|socks5):$/.test(url.protocol) || !url.hostname || (url.protocol === 'socks5:' && !url.port) || url.username || url.password || (url.pathname && url.pathname !== '/') || url.search || url.hash || Number(url.port) > 65535) throw new Error('代理地址无效，请使用不含凭据的 HTTP、HTTPS 或 SOCKS5 地址。')
  return url.href
}
function loopback(url: URL): boolean {
  const host = url.hostname.toLowerCase()
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || (isIP(host) === 4 && host.startsWith('127.'))
}
async function windowsSystemLookup(url: URL): Promise<string | undefined> {
  const hit = cache.get(url.href)
  if (hit && hit.until > Date.now()) return hit.value
  const root = process.env.SystemRoot || process.env.SYSTEMROOT
  if (!root) throw new Error('无法读取系统代理，请检查 Windows 系统设置。')
  const script = "$ErrorActionPreference='Stop'; $u=[Uri]([Console]::In.ReadToEnd()); [Console]::Out.Write([Net.WebRequest]::GetSystemWebProxy().GetProxy($u).AbsoluteUri)"
  const env = { SystemRoot: root, WINDIR: root }
  const result = spawn.sync(join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { input: url.href, encoding: 'utf8', timeout: 2000, maxBuffer: 4096, windowsHide: true, env })
  if (result.status !== 0) throw new Error('无法读取系统代理，请检查 Windows 系统代理设置。')
  const output = result.stdout.trim()
  const value = output && output !== url.href ? proxyAddress(output) : undefined
  if (cache.size >= 64) cache.delete(cache.keys().next().value!)
  cache.set(url.href, { until: Date.now() + 30000, value })
  return value
}
export async function resolveMachineProxyRoute(input: string | URL, snapshot?: Snapshot, systemLookup?: SystemLookup): Promise<Route> {
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('机器服务地址无效。')
  if (loopback(url)) return { mode: 'direct' }
  let settings: ReturnType<typeof resolveMachineProxy>
  try { settings = resolveMachineProxy(snapshot ?? readMachineProxy()) }
  catch { throw new Error('机器代理设置不可用，请重新保存设置。') }
  if (settings.mode === 'direct') return { mode: 'direct' }
  if (settings.mode === 'manual') return { mode: 'proxy', proxyUrl: proxyAddress(settings.proxyUrl ?? '') }
  if (!systemLookup && process.platform !== 'win32') return { mode: 'environment' }
  const proxy = await (systemLookup ?? windowsSystemLookup)(url)
  return proxy ? { mode: 'proxy', proxyUrl: proxyAddress(proxy) } : { mode: 'direct' }
}
export async function machineFetch(url: URL, init: RequestInit): Promise<{ response: Response; close: () => Promise<void> }> {
  const route = await resolveMachineProxyRoute(url)
  const tls = { rejectUnauthorized: true }
  const dispatcher = route.mode === 'proxy'
    ? new ProxyAgent({ uri: route.proxyUrl, requestTls: tls, proxyTls: route.proxyUrl.startsWith('https:') ? tls : undefined })
    : route.mode === 'environment' ? new EnvHttpProxyAgent({ connect: tls, requestTls: tls, proxyTls: tls }) : new Agent({ connect: tls })
  try {
    const response = await undiciFetch(url, { ...init, dispatcher } as Parameters<typeof undiciFetch>[1])
    return { response: response as unknown as Response, close: async () => { await dispatcher.destroy().catch(() => undefined) } }
  } catch {
    await dispatcher.destroy().catch(() => undefined)
    throw new Error(route.mode === 'proxy' ? '无法通过代理连接机器服务，请检查代理地址和网络。' : '无法连接机器服务，请检查网络。')
  }
}
