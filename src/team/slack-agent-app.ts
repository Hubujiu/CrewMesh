import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { slackAgentActionId, slackAgentActionName, slackAgentActionPath, slackAgentAppOAuthPath } from '../shared/slack-agent-app.js'
import type { SlackAgentHistoryScope } from '../shared/slack-agent-app.js'
import { slackAgentWebhookPath } from '../shared/webhook.js'
import { createSlackAgentReplyProvider } from './slack-agent-replies.js'

type Creation = { state: 'created'; appId: string; clientId: string; clientSecret: string; signingSecret: string } | { state: 'failed' | 'uncertain'; message: string }
export interface SlackAgentAppProvider {
  publicOrigin: string
  create(configToken: string, name: string): Promise<Creation>
  configureEvents(configToken: string, input: { appId: string; name: string; bindingId: string }): Promise<void>
  sealClientSecret(secret: string, scope: string): string
  openClientSecret(credential: string, scope: string): string
  authorize(input: { state: string; clientId: string; workspaceId: string; messageShortcut?: boolean; historyScope?: SlackAgentHistoryScope }): string
  exchange(input: { code: string; clientId: string; clientSecret: string; workspaceId: string; appId: string; messageShortcut?: boolean; historyScope?: SlackAgentHistoryScope }): Promise<string>
  sealBot(token: string, scope: string): string
}
const appIdPattern = /^A[A-Z0-9]{5,63}$/, workspacePattern = /^T[A-Z0-9]{5,63}$/, clientPattern = /^[0-9]+\.[0-9]+$/
const secretPattern = /^[a-fA-F0-9]{32}$/, configPattern = /^xoxe\.xoxp-[A-Za-z0-9-]{10,500}$/
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const scopeValid = (scope: string) => typeof scope === 'string' && scope.length > 0 && scope.length <= 512
const validName = (name: string) => typeof name === 'string' && name.trim() === name && name.length >= 1 && name.length <= 35 && !/[\u0000-\u001f\u007f-\u009f]/.test(name)
const botScopes = (messageShortcut?: boolean, historyScope?: SlackAgentHistoryScope) => [
  'app_mentions:read', 'chat:write', ...(messageShortcut ? ['commands'] : []), ...(historyScope ? [historyScope] : []),
]

export function createSlackAgentAppProvider(env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch): SlackAgentAppProvider | undefined {
  const replies = createSlackAgentReplyProvider(env, request), encoded = env.CREWMESH_SLACK_TOKEN_KEY
  if (!replies || !encoded) return undefined
  let url: URL
  try { url = new URL(env.CREWMESH_SLACK_PUBLIC_URL ?? ''); if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined } catch { return undefined }
  const origin = url.origin, redirect = `${origin}${slackAgentAppOAuthPath}`, key = Buffer.from(encoded, 'base64')
  const manifest = (name: string, bindingId?: string) => ({
    display_information: { name },
    features: {
      bot_user: { display_name: name, always_online: false },
      ...(bindingId ? { shortcuts: [{ name: slackAgentActionName, type: 'message', callback_id: slackAgentActionId, description: '将所选消息提交至 CrewMesh 审阅' }] } : {}),
    },
    oauth_config: { redirect_urls: [redirect], scopes: { bot: botScopes(Boolean(bindingId)) } },
    ...(bindingId ? { settings: {
      event_subscriptions: { request_url: `${origin}${slackAgentWebhookPath}${bindingId}`, bot_events: ['app_mention'] },
      interactivity: { is_enabled: true, request_url: `${origin}${slackAgentActionPath}${bindingId}` },
    } } : {}),
  })
  async function call(method: 'apps.manifest.create' | 'apps.manifest.update' | 'oauth.v2.access', body: Record<string, string>, authorization: string): Promise<{ status: number; data?: Record<string, any> }> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error()) }, 7000) })
      return await Promise.race([(async () => {
        const oauth = method === 'oauth.v2.access'
        const response = await request(`https://slack.com/api/${method}`, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { 'content-type': oauth ? 'application/x-www-form-urlencoded' : 'application/json', authorization },
          body: oauth ? new URLSearchParams(body).toString() : JSON.stringify(body) })
        if (controller.signal.aborted || response.status === 429 || response.status >= 500 || response.status >= 300 && response.status < 400) { void response.body?.cancel().catch(() => undefined); return { status: response.status } }
        const reader = response.body?.getReader(); if (!reader) return { status: response.status }
        const chunks: Uint8Array[] = []; let size = 0
        while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length
          if (size > 65536) { void reader.cancel().catch(() => undefined); return { status: response.status } } chunks.push(part.value) }
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        return { status: response.status, data: data && typeof data === 'object' && !Array.isArray(data) ? data : undefined }
      })(), timeout])
    } finally { if (timer) clearTimeout(timer) }
  }
  return {
    publicOrigin: origin,
    async create(configToken, name) {
      if (!configPattern.test(configToken) || !validName(name)) return { state: 'failed', message: 'Slack 配置令牌或应用名称无效。' }
      try {
        const { status, data } = await call('apps.manifest.create', { manifest: JSON.stringify(manifest(name)) }, `Bearer ${configToken}`)
        const appId = data?.app_id, clientId = data?.credentials?.client_id
        const clientSecret = data?.credentials?.client_secret, signingSecret = data?.credentials?.signing_secret
        if (status === 200 && data?.ok === true && typeof appId === 'string' && appIdPattern.test(appId) && typeof clientId === 'string' && clientPattern.test(clientId) &&
          typeof clientSecret === 'string' && secretPattern.test(clientSecret) && typeof signingSecret === 'string' && secretPattern.test(signingSecret))
          return { state: 'created', appId, clientId, clientSecret, signingSecret }
        if (status === 429 || data?.ok === false && ['invalid_auth', 'token_revoked', 'token_expired', 'missing_scope', 'invalid_manifest', 'not_allowed_token_type'].includes(data.error)) return { state: 'failed', message: 'Slack 拒绝创建应用，请检查配置令牌和权限。' }
      } catch { /* Creation may have reached Slack. */ }
      return { state: 'uncertain', message: '无法确认 Slack 应用是否已创建，请先检查 Slack 应用列表。' }
    },
    async configureEvents(configToken, input) {
      if (!configPattern.test(configToken) || !appIdPattern.test(input.appId) || !uuidPattern.test(input.bindingId) || !validName(input.name)) throw new Error('Slack 应用设置无效。')
      try { const result = await call('apps.manifest.update', { app_id: input.appId, manifest: JSON.stringify(manifest(input.name, input.bindingId)) }, `Bearer ${configToken}`)
        if (result.status !== 200 || result.data?.ok !== true) throw new Error()
      } catch { throw new Error('Slack 事件配置未确认，请检查 Slack 应用设置。') }
    },
    sealClientSecret(secret, scope) {
      if (!secretPattern.test(secret) || !scopeValid(scope)) throw new Error('Slack 客户端凭据无效。')
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from(`slack-app:${scope}`))
      const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
      return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`
    },
    openClientSecret(credential, scope) {
      try { if (!scopeValid(scope)) throw new Error(); const parts = credential.split('.')
        if (parts.length !== 4 || parts[0] !== 'v1' || parts.slice(1).some(x => !/^[A-Za-z0-9_-]+$/.test(x))) throw new Error()
        const [iv, tag, ciphertext] = parts.slice(1).map(x => Buffer.from(x, 'base64url'))
        if (iv.length !== 12 || tag.length !== 16 || ciphertext.length !== 32 || [iv, tag, ciphertext].some((x, i) => x.toString('base64url') !== parts[i + 1])) throw new Error()
        const cipher = createDecipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from(`slack-app:${scope}`)); cipher.setAuthTag(tag)
        const result = Buffer.concat([cipher.update(ciphertext), cipher.final()]).toString('utf8'); if (!secretPattern.test(result)) throw new Error(); return result
      } catch { throw new Error('Slack 客户端凭据无法解密。') }
    },
    authorize({ state, clientId, workspaceId, messageShortcut, historyScope }) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(state) || Buffer.from(state, 'base64url').toString('base64url') !== state || !clientPattern.test(clientId) || !workspacePattern.test(workspaceId)) throw new Error('Slack 授权参数无效。')
      const target = new URL('https://slack.com/oauth/v2/authorize')
      for (const [k, v] of Object.entries({ client_id: clientId, scope: botScopes(messageShortcut, historyScope).join(','), redirect_uri: redirect, state, team: workspaceId })) target.searchParams.set(k, v)
      return target.toString()
    },
    async exchange({ code, clientId, clientSecret, workspaceId, appId, messageShortcut, historyScope }) {
      if (!/^[A-Za-z0-9._-]{1,1024}$/.test(code) || !clientPattern.test(clientId) || !secretPattern.test(clientSecret) || !workspacePattern.test(workspaceId) || !appIdPattern.test(appId)) throw new Error('Slack 授权参数无效。')
      try {
        const authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
        const result = await call('oauth.v2.access', { code, redirect_uri: redirect }, authorization), data = result.data
        if (result.status !== 200 || data?.ok !== true || data.token_type !== 'bot' || data.app_id !== appId || data.team?.id !== workspaceId ||
          data.is_enterprise_install !== undefined && data.is_enterprise_install !== false || data.refresh_token !== undefined || data.expires_in !== undefined ||
          typeof data.scope !== 'string' || !botScopes(messageShortcut, historyScope).every(scope => data.scope.split(',').includes(scope)) || typeof data.access_token !== 'string') throw new Error()
        await replies.verify(data.access_token, workspaceId)
        return data.access_token
      } catch { throw new Error('Slack 应用安装验证失败，请重新授权。') }
    },
    sealBot: (token, scope) => replies.seal(token, scope),
  }
}
