export type NetworkProxySettings = { mode: 'system' | 'direct' | 'manual'; proxyUrl?: string }
export type NetworkProxyTest = { ok: boolean; route: string; message: string }

export type MachineProxySettings = { mode: 'desktop' | NetworkProxySettings['mode']; proxyUrl?: string }
export type MachineProxySnapshot = { settings: MachineProxySettings; desktop: NetworkProxySettings }

export function validateNetworkProxy(input: unknown): NetworkProxySettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('代理设置无效。')
  const value = input as Record<string, unknown>
  if (Object.keys(value).some(key => key !== 'mode' && key !== 'proxyUrl')) throw new Error('代理设置无效。')
  if (value.mode === 'system' || value.mode === 'direct') {
    if (value.proxyUrl !== undefined && value.proxyUrl !== '') throw new Error('当前模式不使用代理地址。')
    return { mode: value.mode }
  }
  if (value.mode !== 'manual') throw new Error('代理设置无效。')
  if (typeof value.proxyUrl !== 'string' || value.proxyUrl.length > 512 || /[\s\u0000-\u001f]/.test(value.proxyUrl)) throw new Error('请输入代理地址。')
  const match = /^(?:https?|socks5):\/\/(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d{1,5})\/?$/i.exec(value.proxyUrl)
  const port = match && Number(match[1])
  let url: URL
  try { url = new URL(value.proxyUrl) } catch { throw new Error('请输入有效代理地址。') }
  if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || !url.hostname || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash || !port || port > 65535) {
    throw new Error('请使用不含凭据的 HTTP、HTTPS 或 SOCKS5 主机与端口。')
  }
  return { mode: 'manual', proxyUrl: `${url.protocol}//${url.hostname}:${port}` }
}

export function validateMachineProxy(input: unknown): MachineProxySettings {
  if (input && typeof input === 'object' && 'mode' in input && input.mode === 'desktop') {
    if (Object.keys(input).some(key => key !== 'mode' && key !== 'proxyUrl') || ('proxyUrl' in input && input.proxyUrl !== undefined && input.proxyUrl !== '')) {
      throw new Error('跟随桌面端时无需填写代理地址。')
    }
    return { mode: 'desktop' }
  }
  return validateNetworkProxy(input)
}
