import { slackWorkspaceOAuthPath } from '../shared/slack-workspace.js'
import { createSlackAgentReplyProvider } from './slack-agent-replies.js'

export interface SlackWorkspaceOAuthProvider {
  authorizationUrl(state: string, workspaceId?: string): string
  exchange(code: string): Promise<{ workspaceId: string; workspaceName: string; botToken: string; composerPreviews?: true; assistantAppId?: string }>
  seal(token: string, scope: string): string
}

export function createSlackWorkspaceOAuth(env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch, taskAppId?: string, linkPreviews = false, composerPreviews = false, assistantMessages = false): SlackWorkspaceOAuthProvider | undefined {
  const clientId = env.CREWMESH_SLACK_CLIENT_ID, clientSecret = env.CREWMESH_SLACK_CLIENT_SECRET
  const replies = createSlackAgentReplyProvider(env, request)
  if ((composerPreviews && !linkPreviews) || (assistantMessages && !taskAppId)) return undefined
  if (!clientId || !/^[0-9]+\.[0-9]+$/.test(clientId) || !clientSecret || !/^[A-Za-z0-9]{16,128}$/.test(clientSecret) || !replies) return undefined
  let origin: URL
  try {
    origin = new URL(env.CREWMESH_SLACK_PUBLIC_URL ?? '')
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return undefined
  } catch { return undefined }
  const redirect = `${origin.origin}${slackWorkspaceOAuthPath}`
  const scopes = taskAppId ? ['chat:write', 'commands'] : ['chat:write']
  if (linkPreviews) scopes.push('links:read')
  if (composerPreviews) scopes.push('links:write')
  if (assistantMessages) scopes.push('im:history')
  return {
    authorizationUrl(state, workspaceId) {
      if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state) || Buffer.from(state, 'base64url').length !== 32 || Buffer.from(state, 'base64url').toString('base64url') !== state) throw new Error('Slack 授权状态无效。')
      const url = new URL('https://slack.com/oauth/v2/authorize')
      url.searchParams.set('client_id', clientId)
      url.searchParams.set('scope', scopes.join(','))
      url.searchParams.set('redirect_uri', redirect)
      url.searchParams.set('state', state)
      if (workspaceId !== undefined) {
        if (!/^T[A-Z0-9]{5,63}$/.test(workspaceId)) throw new Error('Slack 工作区 ID 无效。')
        url.searchParams.set('team', workspaceId)
      }
      return url.toString()
    },
    async exchange(code) {
      if (typeof code !== 'string' || !/^[A-Za-z0-9._-]{1,1024}$/.test(code)) throw new Error('Slack 授权码无效。')
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')) }, 8_000) })
        const result = await Promise.race([(async () => {
          const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirect })
          const response = await request('https://slack.com/api/oauth.v2.access', { method: 'POST', redirect: 'error', signal: controller.signal,
            headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() })
          if (controller.signal.aborted || !response.ok) { void response.body?.cancel().catch(() => undefined); throw new Error() }
          const reader = response.body?.getReader()
          if (!reader) throw new Error()
          const chunks: Uint8Array[] = []; let size = 0
          while (true) {
            const chunk = await reader.read()
            if (chunk.done) break
            size += chunk.value.length
            if (size > 65536) { void reader.cancel().catch(() => undefined); throw new Error() }
            chunks.push(chunk.value)
          }
          return JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            ok?: unknown; token_type?: unknown; access_token?: unknown; scope?: unknown; app_id?: unknown; is_enterprise_install?: unknown; refresh_token?: unknown; expires_in?: unknown
            team?: { id?: unknown; name?: unknown }
          }
        })(), deadline])
        if (timer) { clearTimeout(timer); timer = undefined }
        if (result.ok !== true || result.token_type !== 'bot' || (taskAppId !== undefined && result.app_id !== taskAppId) ||
          (result.is_enterprise_install !== undefined && result.is_enterprise_install !== false) ||
          result.refresh_token !== undefined || result.expires_in !== undefined ||
          typeof result.access_token !== 'string' || typeof result.scope !== 'string' ||
          !scopes.every(scope => (result.scope as string).split(',').includes(scope)) ||
          typeof result.team?.id !== 'string' || !/^T[A-Z0-9]{5,63}$/.test(result.team.id) ||
          typeof result.team.name !== 'string' || !result.team.name.trim() || result.team.name.length > 200 || /[\u0000-\u001f\u007f-\u009f]/.test(result.team.name)) throw new Error()
        await replies.verify(result.access_token, result.team.id)
        return { workspaceId: result.team.id, workspaceName: result.team.name.trim(), botToken: result.access_token,
          ...(composerPreviews ? { composerPreviews: true as const } : {}),
          ...(assistantMessages && taskAppId ? { assistantAppId: taskAppId } : {}) }
      } catch { throw new Error('Slack 工作区授权失败，请重新连接。') }
      finally { if (timer) clearTimeout(timer) }
    },
    seal: (token, scope) => replies.seal(token, scope),
  }
}
