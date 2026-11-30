import type { IncomingMessage } from 'node:http'
import { verifySlackRequest } from './slack-events.js'
import { parseSlackTaskRequest } from './slack-task-commands.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'
import type { TeamStore } from './store.js'
import type { SlackTaskActionResult } from '../shared/slack-task-commands.js'
import { maxSlackTaskCommandBytes } from '../shared/slack-task-commands.js'

export interface SlackTaskHttpConfig {
  appId: string
  signingSecret: string
  publicOrigin: string
}

export function slackTaskHttpConfig(env: NodeJS.ProcessEnv = process.env): SlackTaskHttpConfig | undefined {
  const appId = env.CREWMESH_SLACK_APP_ID
  const signingSecret = env.CREWMESH_SLACK_SIGNING_SECRET
  if (!appId || !/^A[A-Z0-9]{5,63}$/.test(appId) || !signingSecret || !/^[a-f0-9]{32}$/i.test(signingSecret)) return
  try {
    const url = new URL(env.CREWMESH_SLACK_PUBLIC_URL ?? '')
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return
    return { appId, signingSecret, publicOrigin: url.origin }
  } catch { return }
}

function textForSlack(text: string) {
  return text.slice(0, 2800).replace(/[\uD800-\uDBFF]$/, '')
}

export async function readSignedSlackBody(request: IncomingMessage, signingSecret: string, contentType: string, limit: number) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== contentType) {
    throw new WebhookRequestError(415, 'Slack 请求格式无效。')
  }
  const signature = request.headers['x-slack-signature']
  const timestamp = request.headers['x-slack-request-timestamp']
  if (typeof signature !== 'string' || typeof timestamp !== 'string' || !/^v0=[0-9a-f]{64}$/.test(signature) || !/^\d{1,12}$/.test(timestamp)) {
    throw new WebhookRequestError(401, 'Slack 请求签名无效或已过期。')
  }
  const rawBody = await readWebhookBody(request, limit)
  if (!verifySlackRequest({ rawBody, signature, timestamp, signingSecret })) throw new WebhookRequestError(401, 'Slack 请求签名无效或已过期。')
  return rawBody
}

export async function handleSlackTaskCommand(request: IncomingMessage, store: TeamStore, config: SlackTaskHttpConfig) {
  const rawBody = await readSignedSlackBody(request, config.signingSecret, 'application/x-www-form-urlencoded', maxSlackTaskCommandBytes)
  const invocation = parseSlackTaskRequest(rawBody, config.appId)
  if (!invocation) throw new WebhookRequestError(400, 'Slack 命令请求无效。')
  let result: SlackTaskActionResult
  try { result = store.executeSlackTaskCommand(invocation) }
  catch { result = { text: '暂时无法处理该命令，请到 CrewMesh 检查任务后重试。' } }
  const text = textForSlack(result.text)
  const fallback = text.replace(/[&<>]/g, character => character === '&' ? '&amp;' : character === '<' ? '&lt;' : '&gt;').slice(0, 3800)
  const blocks: object[] = [{ type: 'section', text: { type: 'plain_text', text, emoji: false } }]
  const task = result.task
  if (task && /^[0-9a-f-]{36}$/i.test(task.id) && /^[0-9a-f-]{36}$/i.test(task.organizationId) && /^[A-Z0-9-]{3,24}$/.test(task.key)) {
    const url = new URL(`/task/${task.id}`, config.publicOrigin)
    url.searchParams.set('organization', task.organizationId)
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: `<${url.toString()}|在 CrewMesh 打开 ${task.key}>` }] })
  }
  return { response_type: 'ephemeral', text: fallback, mrkdwn: false, unfurl_links: false, unfurl_media: false, blocks }
}
