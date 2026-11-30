import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { slackIdentityOAuthPath } from '../shared/slack-identity'
import { isSlackSignInSecret, slackSignInLifetime, slackSignInLoopbackPath } from '../shared/slack-signin'
import type { SlackSignInProof, SlackSignInTransport } from '../shared/slack-signin'

export async function authorizeSlackOnDesktop<T>(transport: SlackSignInTransport, openBrowser: (url: string) => Promise<void>,
  signal: AbortSignal, redeem: (proof: SlackSignInProof) => Promise<T>): Promise<T> {
  const verifier = randomBytes(32).toString('base64url')
  let deliver!: (handoff: string) => void
  const ready = new Promise<string>(resolve => { deliver = resolve })
  let attempt: string | undefined
  let host = ''
  let accepted = false
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 4096 }, (request, response) => {
    const path = request.url ?? ''
    const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', Connection: 'close' }
    if (accepted || signal.aborted || !attempt || request.method !== 'GET' || request.headers.host !== host ||
        !path.startsWith(`${slackSignInLoopbackPath}?`) || path.length > 512) {
      response.writeHead(404, headers).end()
      return
    }
    const query = new URLSearchParams(path.slice(slackSignInLoopbackPath.length + 1))
    const handoffs = query.getAll('handoff'), attempts = query.getAll('attempt')
    if (attempts.length !== 1 || attempts[0] !== attempt || handoffs.length !== 1 || !isSlackSignInSecret(handoffs[0])) {
      response.writeHead(404, headers).end()
      return
    }
    accepted = true
    response.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" })
    response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>返回 CrewMesh</title><style>html{color-scheme:light dark;font-family:system-ui,sans-serif}main{max-width:37rem;margin:12vh auto;padding:0 1rem}</style><main><h1>返回 CrewMesh</h1><p>授权已送回桌面。请在 CrewMesh 查看登录结果。</p></main></html>')
    server.close()
    deliver(handoffs[0])
  })
  let timeout: ReturnType<typeof setTimeout> | undefined
  let stopWaiting: (() => void) | undefined
  const closeListener = () => { if (server.listening) server.close() }
  signal.addEventListener('abort', closeListener, { once: true })
  try {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
    }).catch(() => { throw new Error('无法打开本机 Slack 登录回调。') })
    signal.throwIfAborted()
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('无法打开本机 Slack 登录回调。')
    host = `127.0.0.1:${address.port}`
    const authorization = await transport.start({ port: address.port, challenge: createHash('sha256').update(verifier).digest('hex') })
    if (!isSlackSignInSecret(authorization?.attempt)) throw new Error('团队服务返回了无效的 Slack 登录请求。')
    attempt = authorization.attempt
    signal.throwIfAborted()
    const url = slackAuthorizationUrl(authorization.authorizationUrl, attempt)
    await openBrowser(url)
    signal.throwIfAborted()
    const interrupted = new Promise<undefined>(resolve => {
      stopWaiting = () => resolve(undefined)
      signal.addEventListener('abort', stopWaiting, { once: true })
      timeout = setTimeout(stopWaiting, slackSignInLifetime)
      timeout.unref()
    })
    const handoff = await Promise.race([ready, interrupted])
    signal.throwIfAborted()
    if (!handoff) throw new Error('Slack 登录已过期，请重试。')
    return await redeem({ attempt, verifier, handoff })
  } finally {
    clearTimeout(timeout)
    if (stopWaiting) signal.removeEventListener('abort', stopWaiting)
    signal.removeEventListener('abort', closeListener)
    closeListener()
    if (attempt) void transport.cancel({ attempt, verifier }).catch(() => undefined)
  }
}

function slackAuthorizationUrl(value: unknown, attempt: string) {
  try {
    if (typeof value !== 'string' || value.length > 4096) throw new Error()
    const url = new URL(value), redirect = new URL(url.searchParams.get('redirect_uri') ?? '')
    if (url.origin !== 'https://slack.com' || url.pathname !== '/openid/connect/authorize' || url.username || url.password || url.hash ||
        url.searchParams.getAll('state').length !== 1 || url.searchParams.get('state') !== attempt || url.searchParams.get('response_type') !== 'code' ||
        redirect.protocol !== 'https:' || redirect.pathname !== slackIdentityOAuthPath || redirect.username || redirect.password || redirect.search || redirect.hash) throw new Error()
    return url.href
  } catch { throw new Error('Slack 登录授权地址无效。') }
}
