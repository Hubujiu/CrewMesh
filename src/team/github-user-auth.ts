import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export interface GitHubUserAuthorization {
  accessToken: string
  expiresAt?: number
  refreshToken?: string
  refreshExpiresAt?: number
}
export interface GitHubUserAuthProvider {
  configured: boolean
  start(): Promise<{ deviceCode: string; userCode: string; verificationUrl: string; expiresIn: number; interval: number }>
  poll(deviceCode: string): Promise<{ state: 'pending' | 'slow_down' | 'expired' | 'denied' } | { state: 'authorized'; authorization: GitHubUserAuthorization }>
  refresh(refreshToken: string): Promise<GitHubUserAuthorization>
  identity(accessToken: string): Promise<{ id: number; login: string }>
  seal(authorization: GitHubUserAuthorization, accountKey: string): string
  open(ciphertext: string, accountKey: string): GitHubUserAuthorization
}

type Options = { env?: NodeJS.ProcessEnv; fetch?: typeof fetch }
const maxResponseBytes = 64 * 1024
const fail = (): never => { throw new Error('GitHub user authorization failed') }
const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value)
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail()
function authorization(value: unknown): GitHubUserAuthorization {
  const v = record(value)
  if (!isString(v.accessToken) || (v.expiresAt !== undefined && !positive(v.expiresAt)) || (v.refreshToken !== undefined && !isString(v.refreshToken)) || (v.refreshExpiresAt !== undefined && !positive(v.refreshExpiresAt))) return fail()
  return { accessToken: v.accessToken, ...(v.expiresAt === undefined ? {} : { expiresAt: v.expiresAt as number }), ...(v.refreshToken === undefined ? {} : { refreshToken: v.refreshToken as string }), ...(v.refreshExpiresAt === undefined ? {} : { refreshExpiresAt: v.refreshExpiresAt as number }) }
}
function tokenResponse(v: Record<string, unknown>): GitHubUserAuthorization {
  if (!isString(v.access_token) || v.token_type !== 'bearer' || v.scope !== '' || (v.expires_in !== undefined && !positive(v.expires_in)) || (v.refresh_token !== undefined && !isString(v.refresh_token)) || (v.refresh_token_expires_in !== undefined && !positive(v.refresh_token_expires_in))) return fail()
  if ((v.refresh_token === undefined) !== (v.refresh_token_expires_in === undefined) || (v.refresh_token !== undefined && v.expires_in === undefined)) return fail()
  const now = Date.now()
  return authorization({ accessToken: v.access_token, ...(v.expires_in === undefined ? {} : { expiresAt: now + (v.expires_in as number) * 1000 }), ...(v.refresh_token === undefined ? {} : { refreshToken: v.refresh_token, refreshExpiresAt: now + (v.refresh_token_expires_in as number) * 1000 }) })
}
export function createGitHubUserAuth(options: Options = {}): GitHubUserAuthProvider {
  const env = options.env ?? process.env
  const clientId = env.CREWMESH_GITHUB_APP_CLIENT_ID
  const encodedKey = env.CREWMESH_GITHUB_USER_TOKEN_KEY
  const key = encodedKey && /^[A-Za-z0-9+/]{43}=$/.test(encodedKey) ? Buffer.from(encodedKey, 'base64') : undefined
  const configured = !!(isString(clientId) && key?.length === 32 && key.toString('base64') === encodedKey)
  const fetcher = options.fetch ?? fetch
  function requireConfig(): void { if (!configured || !key) fail() }
  async function request(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    try {
      const response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) })
      if (!response.ok || !response.body) return fail()
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        while (true) {
          const part = await reader.read()
          if (part.done) break
          size += part.value.byteLength
          if (size > maxResponseBytes) { await reader.cancel(); return fail() }
          chunks.push(part.value)
        }
      } finally { reader.releaseLock() }
      return record(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    } catch { return fail() }
  }
  async function post(url: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    requireConfig()
    return request(url, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId!, ...params }).toString() })
  }
  return {
    configured,
    async start() {
      const v = await post('https://github.com/login/device/code', { scope: 'offline_access' })
      if (!isString(v.device_code) || !isString(v.user_code) || v.verification_uri !== 'https://github.com/login/device' || !positive(v.expires_in) || !positive(v.interval)) return fail()
      return { deviceCode: v.device_code, userCode: v.user_code, verificationUrl: v.verification_uri, expiresIn: v.expires_in, interval: v.interval }
    },
    async poll(deviceCode) {
      if (!isString(deviceCode)) return fail()
      const v = await post('https://github.com/login/oauth/access_token', { device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
      if (v.error !== undefined) {
        switch (v.error) {
          case 'authorization_pending': return { state: 'pending' }
          case 'slow_down': return { state: 'slow_down' }
          case 'expired_token': return { state: 'expired' }
          case 'access_denied': return { state: 'denied' }
          default: return fail()
        }
      }
      return { state: 'authorized', authorization: tokenResponse(v) }
    },
    async refresh(refreshToken) {
      if (!isString(refreshToken)) return fail()
      return tokenResponse(await post('https://github.com/login/oauth/access_token', { grant_type: 'refresh_token', refresh_token: refreshToken }))
    },
    async identity(accessToken) {
      requireConfig()
      if (!isString(accessToken)) return fail()
      const v = await request('https://api.github.com/user', { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${accessToken}`, 'x-github-api-version': '2022-11-28', 'user-agent': 'CrewMesh' } })
      if (!positive(v.id) || !isString(v.login)) return fail()
      return { id: v.id, login: v.login }
    },
    seal(value, accountKey) {
      requireConfig()
      if (!isString(accountKey)) return fail()
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key!, iv)
      cipher.setAAD(Buffer.from(accountKey, 'utf8'))
      const payload = Buffer.concat([cipher.update(JSON.stringify(authorization(value)), 'utf8'), cipher.final()])
      return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${payload.toString('base64url')}`
    },
    open(ciphertext, accountKey) {
      requireConfig()
      if (!isString(accountKey) || !isString(ciphertext)) return fail()
      try {
        const parts = ciphertext.split('.')
        if (parts.length !== 4 || parts[0] !== 'v1' || parts.slice(1).some(x => !/^[A-Za-z0-9_-]+$/.test(x))) return fail()
        const iv = Buffer.from(parts[1], 'base64url'), tag = Buffer.from(parts[2], 'base64url'), data = Buffer.from(parts[3], 'base64url')
        if (iv.length !== 12 || tag.length !== 16 || data.length > maxResponseBytes) return fail()
        const decipher = createDecipheriv('aes-256-gcm', key!, iv)
        decipher.setAAD(Buffer.from(accountKey, 'utf8')); decipher.setAuthTag(tag)
        return authorization(JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')))
      } catch { return fail() }
    }
  }
}

