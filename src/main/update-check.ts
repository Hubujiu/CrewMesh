import type { UpdateCheckResult } from '../shared/application-api'
import { isNewerRelease, releaseVersionParts } from '../shared/release-version.ts'

// Manifest: { "schema": 1, "version": "0.2.12", "releaseUrl": "https://…" }.
export async function checkForUpdates(feed: string | undefined, current: string, request: typeof fetch): Promise<UpdateCheckResult> {
  if (!feed) return { status: 'unconfigured' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 9000)
  try {
    const url = new URL(feed)
    if (url.username || url.password || url.hash || url.search || !(url.protocol === 'https:' || (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]')))) throw new Error('invalid feed')
    const response = await request(url.href, { method: 'GET', redirect: 'error', credentials: 'omit', signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok || !response.body) throw new Error('bad response')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []; let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 16384) { await reader.cancel(); throw new Error('oversized') }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size); let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    const manifest: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('invalid manifest')
    const data = manifest as Record<string, unknown>
    if (data.schema !== 1 || typeof data.version !== 'string' || typeof data.releaseUrl !== 'string' || data.releaseUrl.length > 2048) throw new Error('invalid manifest')
    const release = new URL(data.releaseUrl)
    if (!releaseVersionParts(data.version) || !releaseVersionParts(current) || release.protocol !== 'https:' || release.username || release.password) throw new Error('invalid manifest')
    return isNewerRelease(data.version, current) ? { status: 'available', version: data.version, releaseUrl: release.href } : { status: 'current' }
  } catch { return { status: 'error', message: '无法检查更新。请检查更新源和网络连接后重试。' } }
  finally { clearTimeout(timer); controller.abort() }
}
