import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto'
import type { JsonWebKey } from 'node:crypto'
import { slackIdentityOAuthPath } from '../shared/slack-identity.js'

export interface SlackIdentityProvider {
  authorizationUrl(input: { state: string; nonce: string; workspaceId?: string }): string
  exchange(input: { code: string; nonceHash: string; workspaceId?: string }): Promise<{ workspaceId: string; userId: string; name?: string }>
}

const workspacePattern = /^T[A-Z0-9]{5,63}$/
const randomValue = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) && Buffer.from(value, 'base64url').toString('base64url') === value

export function createSlackIdentityProvider(env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch): SlackIdentityProvider | undefined {
  const clientId = env.CREWMESH_SLACK_CLIENT_ID, clientSecret = env.CREWMESH_SLACK_CLIENT_SECRET
  if (!clientId || !/^[0-9]+\.[0-9]+$/.test(clientId) || !clientSecret || !/^[A-Za-z0-9]{16,128}$/.test(clientSecret)) return undefined
  let origin: URL
  try {
    origin = new URL(env.CREWMESH_SLACK_PUBLIC_URL ?? '')
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return undefined
  } catch { return undefined }
  const redirect = `${origin.origin}${slackIdentityOAuthPath}`
  async function read(url: 'https://slack.com/api/openid.connect.token' | 'https://slack.com/openid/connect/keys', body?: URLSearchParams): Promise<unknown> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error()) }, 8_000) })
      return await Promise.race([(async () => {
        const response = await request(url, { method: body ? 'POST' : 'GET', redirect: 'error', signal: controller.signal,
          ...(body ? { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() } : {}) })
        if (controller.signal.aborted || !response.ok) { void response.body?.cancel().catch(() => undefined); throw new Error() }
        const reader = response.body?.getReader(); if (!reader) throw new Error()
        const chunks: Uint8Array[] = []; let size = 0
        while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length
          if (size > 65536) { void reader.cancel().catch(() => undefined); throw new Error() } chunks.push(part.value) }
        return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
      })(), timeout])
    } finally { if (timer) clearTimeout(timer) }
  }
  return {
    authorizationUrl({ state, nonce, workspaceId }) {
      if (!randomValue(state) || !randomValue(nonce) || workspaceId !== undefined && !workspacePattern.test(workspaceId)) throw new Error('Slack 身份授权参数无效。')
      const url = new URL('https://slack.com/openid/connect/authorize')
      for (const [key, value] of Object.entries({ response_type: 'code', scope: 'openid profile', client_id: clientId, redirect_uri: redirect, state, nonce })) url.searchParams.set(key, value)
      if (workspaceId) url.searchParams.set('team', workspaceId)
      return url.toString()
    },
    async exchange({ code, nonceHash, workspaceId }) {
      if (typeof code !== 'string' || !/^[A-Za-z0-9._-]{1,1024}$/.test(code) || !/^[a-f0-9]{64}$/.test(nonceHash) || workspaceId !== undefined && !workspacePattern.test(workspaceId)) throw new Error('Slack 身份授权参数无效。')
      try {
        const token = await read('https://slack.com/api/openid.connect.token', new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect })) as { ok?: unknown; id_token?: unknown }
        if (token?.ok !== true || typeof token.id_token !== 'string' || token.id_token.length > 16384) throw new Error()
        const parts = token.id_token.split('.')
        if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part) || Buffer.from(part, 'base64url').toString('base64url') !== part)) throw new Error()
        const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: unknown; kid?: unknown }
        if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(header.kid)) throw new Error()
        const jwks = await read('https://slack.com/openid/connect/keys') as { keys?: Array<JsonWebKey & { kid?: string; alg?: string; use?: string }> }
        if (!Array.isArray(jwks?.keys) || jwks.keys.length > 100) throw new Error()
        const keys = jwks.keys.filter(key => key.kid === header.kid && key.kty === 'RSA' && (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig'))
        if (keys.length !== 1) throw new Error()
        const key = createPublicKey({ key: keys[0], format: 'jwk' })
        if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 || !verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) throw new Error()
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
        const now = Math.floor(Date.now() / 1000), userId = claims['https://slack.com/user_id'], signedWorkspaceId = claims['https://slack.com/team_id']
        if (claims.iss !== 'https://slack.com' || claims.aud !== clientId || !Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat) ||
          (claims.exp as number) <= now || (claims.iat as number) > now + 60 || (claims.iat as number) > (claims.exp as number) ||
          typeof claims.nonce !== 'string' || !timingSafeEqual(createHash('sha256').update(claims.nonce).digest(), Buffer.from(nonceHash, 'hex')) ||
          typeof signedWorkspaceId !== 'string' || !workspacePattern.test(signedWorkspaceId) || workspaceId !== undefined && signedWorkspaceId !== workspaceId ||
          typeof userId !== 'string' || !/^[UW][A-Z0-9]{5,63}$/.test(userId) || claims.sub !== userId) throw new Error()
        const name = typeof claims.name === 'string' && claims.name.length <= 200 && !/[\u0000-\u001f\u007f-\u009f]/.test(claims.name) ? claims.name.trim() : ''
        return { workspaceId: signedWorkspaceId, userId, ...(name ? { name } : {}) }
      } catch { throw new Error('Slack 身份验证失败，请重新连接。') }
    },
  }
}
