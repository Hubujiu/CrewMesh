import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { fetchSlackAgentHistory } from './slack-agent-history.js'

export type SlackAgentPostResult = { state: 'sent'; ts: string } | { state: 'failed' | 'uncertain'; error: string; retryAt?: number }
export interface SlackAgentReplyProvider {
  seal(token: string, scope: string): string
  open(credential: string, scope: string): string
  verify(token: string, workspaceId: string): Promise<void>
  post(token: string, input: { channelId: string; threadTs: string; text: string; direct?: true }): Promise<SlackAgentPostResult>
  history?: (token: string, input: Parameters<typeof fetchSlackAgentHistory>[1]) => ReturnType<typeof fetchSlackAgentHistory>
}

const tokenPattern = /^xoxb-[A-Za-z0-9-]{10,240}$/
const channelPattern = /^[CG][A-Z0-9]{5,63}$/
const directChannelPattern = /^D[A-Z0-9]{5,63}$/
const tsPattern = /^\d{1,20}\.\d{1,12}$/
const timeoutMs = 8_000

function requireToken(token: string) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) throw new Error('Slack Bot Token 格式无效。')
}
function requireScope(scope: string) {
  if (typeof scope !== 'string' || !scope || scope.length > 512) throw new Error('Slack 凭据作用域无效。')
}

export function createSlackAgentReplyProvider(env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch): SlackAgentReplyProvider | undefined {
  const encoded = env.CREWMESH_SLACK_TOKEN_KEY
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return undefined
  const key = Buffer.from(encoded, 'base64')
  if (key.length !== 32 || key.toString('base64') !== encoded) return undefined

  async function call(method: 'auth.test' | 'chat.postMessage', token: string, body: object) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')) }, timeoutMs) })
      const result = await Promise.race([(async () => {
        const response = await request(`https://slack.com/api/${method}`, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        if (controller.signal.aborted || response.status === 429 || response.status >= 500 || response.status >= 300 && response.status < 400) {
          void response.body?.cancel().catch(() => undefined)
          return { status: response.status, retryAfter: response.headers.get('retry-after'), data: undefined }
        }
        const reader = response.body?.getReader()
        if (!reader) return { status: response.status, data: undefined }
        let size = 0
        const chunks: Uint8Array[] = []
        while (true) {
          const part = await reader.read()
          if (part.done) break
          size += part.value.length
          if (size > 65536) { await reader.cancel(); return { status: response.status, data: undefined } }
          chunks.push(part.value)
        }
        let data: unknown
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { data = undefined }
        return { status: response.status, data }
      })(), deadline])
      return result
    } finally { if (timer) clearTimeout(timer) }
  }

  return {
    history: (token, input) => fetchSlackAgentHistory(token, input, request),
    seal(token, scope) {
      requireToken(token); requireScope(scope)
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(scope, 'utf8'))
      const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
      return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`
    },
    open(credential, scope) {
      requireScope(scope)
      try {
        const parts = credential.split('.')
        if (parts.length !== 4 || parts[0] !== 'v1' || parts.slice(1).some(value => !/^[A-Za-z0-9_-]+$/.test(value))) throw new Error()
        const iv = Buffer.from(parts[1], 'base64url'), tag = Buffer.from(parts[2], 'base64url'), encrypted = Buffer.from(parts[3], 'base64url')
        if (iv.length !== 12 || tag.length !== 16 || encrypted.length > 256 ||
          [iv, tag, encrypted].some((value, index) => value.toString('base64url') !== parts[index + 1])) throw new Error()
        const decipher = createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAAD(Buffer.from(scope, 'utf8')); decipher.setAuthTag(tag)
        const token = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
        requireToken(token)
        return token
      } catch { throw new Error('Slack 凭据无法解密。') }
    },
    async verify(token, workspaceId) {
      requireToken(token)
      if (!/^T[A-Z0-9]{5,63}$/.test(workspaceId)) throw new Error('Slack 工作区 ID 无效。')
      try {
        const result = await call('auth.test', token, {})
        const data = result.data as { ok?: unknown; team_id?: unknown; bot_id?: unknown } | undefined
        if (result.status !== 200 || data?.ok !== true || data.team_id !== workspaceId || typeof data.bot_id !== 'string' || !/^B[A-Z0-9]+$/.test(data.bot_id)) throw new Error()
      } catch { throw new Error('Slack Bot Token 验证失败或工作区不匹配。') }
    },
    async post(token, input) {
      try { requireToken(token) } catch { return { state: 'failed', error: 'Slack Bot Token 格式无效。' } }
      const destination = input?.direct === true ? directChannelPattern : channelPattern
      if (!input || !destination.test(input.channelId) || !tsPattern.test(input.threadTs) || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 40000) {
        return { state: 'failed', error: 'Slack 回复内容或目标无效。' }
      }
      const text = input.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      try {
        const result = await call('chat.postMessage', token, { channel: input.channelId, thread_ts: input.threadTs, reply_broadcast: false, text, mrkdwn: false, parse: 'none', link_names: false, unfurl_links: false, unfurl_media: false })
        if (result.status === 429) {
          const seconds = typeof result.retryAfter === 'string' && /^\d{1,8}$/.test(result.retryAfter) ? Math.max(1, Number(result.retryAfter)) : 60
          return { state: 'failed', error: 'Slack 请求过于频繁，请稍后重试。', retryAt: Date.now() + seconds * 1000 }
        }
        const data = result.data as { ok?: unknown; ts?: unknown; channel?: unknown; error?: unknown } | undefined
        const rejected: Record<string, string> = {
          missing_scope: 'Slack 应用需要 chat:write 权限，请更新授权。',
          not_in_channel: '请先将 Slack 应用邀请到目标频道。', no_permission: 'Slack 未允许发送，请检查频道权限并邀请应用。',
          invalid_auth: 'Slack Bot Token 无效，请重新配置。', token_revoked: 'Slack Bot Token 已撤销，请重新配置。', token_expired: 'Slack Bot Token 已过期，请重新配置。', not_authed: 'Slack Bot Token 未通过验证，请重新配置。',
          channel_not_found: 'Slack 频道不可访问，请检查频道并邀请应用。', is_archived: 'Slack 频道已归档，无法发送回复。',
          cannot_reply_to_message: 'Slack 消息不支持线程回复。', thread_not_found: 'Slack 原始线程不可用。', message_not_found: 'Slack 原始消息不可用。',
        }
        if (data?.ok === false && typeof data.error === 'string' && Object.hasOwn(rejected, data.error)) return { state: 'failed', error: rejected[data.error] }
        if (data?.ok === false && data.error === 'ratelimited') return { state: 'failed', error: 'Slack 请求过于频繁，请稍后重试。', retryAt: Date.now() + 60_000 }
        if (result.status === 200 && data?.ok === true && data.channel === input.channelId && typeof data.ts === 'string' && tsPattern.test(data.ts)) return { state: 'sent', ts: data.ts }
      } catch { /* The request might have reached Slack. */ }
      return { state: 'uncertain', error: '无法确认 Slack 是否已收到回复。' }
    },
  }
}
