import { machineConversationTaskCliPath } from '../shared/cli-tasks.js'
import { json } from './http-response.js'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { formatTaskDeepLink } from '../shared/task-deep-link.js'
import { maxTaskCommentAttachmentBytes } from '../shared/project.js'
import { machineSkillClaimPath, machineSkillReadPath, maxSharedSkillUploadBytes, sharedSkillUploadPath } from '../shared/space-skills.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AuthenticationError, TeamStore } from './store.js'
import { PostgresStatePersistence } from './postgres-persistence.js'
import { WorkspacePersistenceError } from './state-persistence.js'
import { conversationAttachmentPath, machineConfiguredConversationClaimPath, machineConversationApprovalPath, machineConversationAttachmentPath, machineConversationClaimPath, machineConversationPresencePath } from '../shared/conversation-execution.js'
import { pairedRunProgressBodyLimit, pairedRunProgressPath } from '../shared/paired-run-progress.js'
import { startIterationMaintenance } from './iteration-maintenance.js'
import type { IterationMaintenanceOptions } from './iteration-maintenance.js'
import { createNotificationEmailSender, deliverInvitation } from './email.js'
import { isEmailNotificationCommand } from '../shared/email-notifications.js'
import { slackAgentWebhookPath, slackTaskWebhookPath, taskWebhookPath } from '../shared/webhook.js'
import { handleTaskWebhook } from './task-webhook.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'
import { handleAutomationWebhook } from './automation-webhook.js'
import { automationWebhookPath } from '../shared/webhook.js'
import { handleGitHubTaskWebhook } from './github-task-webhook.js'
import { githubTaskWebhookPath } from '../shared/github-tasks.js'
import { buglyWebhookPath } from '../shared/bugly.js'
import { createBuglyProvider, handleBuglyWebhook } from './bugly.js'
import { gitLabWebhookPath, isGitLabCommand, repositoryWebhookKinds, repositoryWebhookPaths } from '../shared/gitlab.js'
import { createGitLabApi } from './gitlab-api.js'
import { handleGitLabWebhook } from './gitlab-webhook.js'
import { handleRepositoryWebhook } from './repository-webhook.js'
import { azureOAuthCallbackPath, azureWebhookPath, isAzureDevOpsCommand } from '../shared/azure-devops.js'
import { createAzureDevOpsApi } from './azure-devops-api.js'
import { handleAzureDevOpsWebhook } from './azure-devops-webhook.js'
import { isTapdCommand, tapdWebhookPath } from '../shared/tapd.js'
import { createTapdApi } from './tapd-api.js'
import { handleTapdWebhook } from './tapd-webhook.js'
import { createGitHubAppProvider } from './github-app.js'
import { createGitHubUserAuth } from './github-user-auth.js'
import { createSlackAgentReplyProvider } from './slack-agent-replies.js'
import { createSlackAgentAppProvider } from './slack-agent-app.js'
import { slackAgentActionPath, slackAgentAppOAuthPath } from '../shared/slack-agent-app.js'
import { maxSlackAgentActionBytes, sendSlackAgentActionReceipt } from './slack-agent-actions.js'
import { createSlackWorkspaceOAuth } from './slack-workspace-oauth.js'
import { slackWorkspaceOAuthPath } from '../shared/slack-workspace.js'
import { slackIdentityOAuthPath } from '../shared/slack-identity.js'
import { slackSignInApiPath } from '../shared/slack-signin.js'
import { createSlackIdentityProvider } from './slack-identity.js'
import { slackTaskCommandPath } from '../shared/slack-task-commands.js'
import { slackLinkPreviewPath } from '../shared/slack-link-preview.js'
import { createSlackLinkPreviewProvider, parseSlackLinkEvent } from './slack-link-preview.js'
import { maxSlackAssistantBodyBytes, parseSlackAssistantEvent } from './slack-assistant.js'
import { handleSlackTaskCommand, readSignedSlackBody, slackTaskHttpConfig } from './slack-task-http.js'
import type { SlackTaskHttpConfig } from './slack-task-http.js'
import { MachineAuthorizationError } from './machine-registry.js'
import { executionEventsPath, machineEventsPath } from '../shared/team-events.js'
import { machineCrewFileReadPath } from '../shared/crew-workspace.js'
import { streamTeamEvents } from './team-events.js'
import { machineExecutionClaimPath, machineWorkspaceClaimPath } from '../shared/machines.js'
import { crewMcpOAuthCallbackPath, managedCrewClaimPath, managedCrewToolPath } from '../shared/crew-integrations.js'

const maxRequestBytes = 5 * 1024 * 1024
const authWindow = 60_000
const taskLanding = /^\/task\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\?organization=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
const slackOAuthResultPath = '/integrations/slack/oauth/result'
const slackOAuthResults = {
  connected: '授权流程已完成。请返回 CrewMesh 查看 Slack 绑定状态。',
  denied: 'Slack 授权已取消。你可以返回 CrewMesh 再试一次。',
  expired: '授权请求已过期或无效。请返回 CrewMesh 发起新的授权。',
  failed: '未能完成 Slack 授权。请返回 CrewMesh 检查绑定状态。',
} as const

async function handleSlackOAuth(url: URL, response: ServerResponse, store: TeamStore) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
  if (url.pathname === slackOAuthResultPath) {
    const status = url.searchParams.get('status') ?? ''
    const message = Object.hasOwn(slackOAuthResults, status) ? slackOAuthResults[status as keyof typeof slackOAuthResults] : slackOAuthResults.expired
    response.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" })
    response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CrewMesh · Slack</title><style>html{color-scheme:light dark;font-family:system-ui,sans-serif}main{max-width:38rem;margin:12vh auto;padding:0 1.5rem;line-height:1.6}</style><main><h1>CrewMesh · Slack</h1><p>${message}</p></main></html>`)
    return
  }
  const states = url.searchParams.getAll('state')
  const codes = url.searchParams.getAll('code')
  const errors = url.searchParams.getAll('error')
  let status: keyof typeof slackOAuthResults = 'expired'
  if (states.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(states[0]) &&
      (codes.length === 1 && errors.length === 0 && /^[\x21-\x7e]{1,1024}$/.test(codes[0]) ||
       errors.length === 1 && codes.length === 0 && /^[a-z_]{1,80}$/.test(errors[0]))) {
    const authorization = { state: states[0], code: codes[0], error: errors[0] }
    try {
      if (url.pathname === slackAgentAppOAuthPath) status = await store.completeSlackAgentAppAuthorization(authorization)
      else if (url.pathname === slackIdentityOAuthPath) {
        const handoff = await store.completeSlackSignIn(authorization)
        if (handoff) {
          response.writeHead(303, { ...headers, Location: handoff })
          response.end()
          return
        }
        status = await store.completeSlackIdentityAuthorization(authorization)
      }
      else status = await store.completeSlackWorkspaceAuthorization(authorization)
    }
    catch { status = 'failed' }
  }
  response.writeHead(303, { ...headers, Location: `${slackOAuthResultPath}?status=${status}` })
  response.end()
}

async function readBody(request: IncomingMessage, maximum = maxRequestBytes) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maximum) throw new Error('请求过大。')
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请求格式无效。')
  return value
}

async function readAttachment(request: IncomingMessage): Promise<Uint8Array> {
  const declared = request.headers['content-length']
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > maxTaskCommentAttachmentBytes)) throw new Error('附件大小无效。')
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > maxTaskCommentAttachmentBytes) throw new Error('附件大小超出限制。')
    chunks.push(data)
  }
  if (!size) throw new Error('附件不能为空。')
  return Buffer.concat(chunks, size)
}
function attachmentParameter(url: URL, name: string): string {
  const values = url.searchParams.getAll(name)
  if (values.length !== 1 || !values[0] || values[0].length > 128) throw new Error('附件请求无效。')
  return values[0]
}

export function createTeamServer(store: TeamStore, iterationMaintenance?: IterationMaintenanceOptions, slackTasks?: SlackTaskHttpConfig,
  slackPreviews?: SlackTaskHttpConfig, slackActionReceipt = sendSlackAgentActionReceipt, slackAssistant?: SlackTaskHttpConfig) {
  const slackWorkspaceEvents = slackAssistant ?? slackPreviews
  const attempts = new Map<string, { hits: number; reset: number }>()
  let authenticating = 0
  function admitAuthentication(request: IncomingMessage, response: ServerResponse) {
    const address = request.socket.remoteAddress ?? ''
    const now = Date.now()
    for (const [key, entry] of attempts) if (entry.reset <= now) attempts.delete(key)
    const attempt = attempts.get(address) ?? { hits: 0, reset: now + authWindow }
    if (authenticating >= 4 || attempt.hits >= 20) {
      json(response, 429, { error: '认证请求较多，请稍后再试。' })
      return
    }
    attempt.hits++
    attempts.set(address, attempt)
    authenticating++
    return () => { authenticating-- }
  }
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (request, response) => {
    try {
      const path = request.url ?? ''
      const healthy = store.healthy()
      if (request.method === 'GET' && path === '/healthz') {
        json(response, healthy ? 200 : 503, { status: healthy ? 'ok' : 'unavailable' })
        return
      }
      if (!healthy) throw new WorkspacePersistenceError('工作区数据库不可用。')
      if (request.method === 'GET' && path === slackSignInApiPath) {
        json(response, 200, { result: store.slackSignInAvailable() })
        return
      }
      if (request.method === 'POST' && [`${slackSignInApiPath}/start`, `${slackSignInApiPath}/redeem`, `${slackSignInApiPath}/cancel`].includes(path)) {
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          json(response, 415, { error: '请求格式无效。' })
          return
        }
        const input = await readBody(request, 2048)
        if (path === `${slackSignInApiPath}/start`) {
          const finish = admitAuthentication(request, response)
          if (!finish) return
          try { json(response, 200, { result: store.startSlackSignIn(input) }) }
          finally { finish() }
        } else if (path === `${slackSignInApiPath}/redeem`) json(response, 200, { result: store.redeemSlackSignIn(input) })
        else { store.cancelSlackSignIn(input); json(response, 200, {}) }
        return
      }
      if (path.startsWith(slackAgentActionPath)) {
        const id = path.slice(slackAgentActionPath.length)
        if (request.method !== 'POST' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new WebhookRequestError(404, '接口不存在。')
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
          throw new WebhookRequestError(415, 'Slack 请求格式无效。')
        }
        const signature = request.headers['x-slack-signature'], timestamp = request.headers['x-slack-request-timestamp']
        if (typeof signature !== 'string' || !/^v0=[0-9a-f]{64}$/.test(signature) || typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp)) {
          throw new WebhookRequestError(401, 'Slack 签名无效或已过期。')
        }
        const rawBody = await readWebhookBody(request, maxSlackAgentActionBytes)
        const outcome = store.ingestSlackAgentAction(id, { rawBody, timestamp, signature })
        response.writeHead(200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.end()
        if (outcome.responseUrl) void slackActionReceipt(outcome).catch(() => undefined)
        return
      }
      if (path === slackLinkPreviewPath && request.method === 'POST' && slackWorkspaceEvents) {
        const body = await readSignedSlackBody(request, slackWorkspaceEvents.signingSecret, 'application/json', maxSlackAssistantBodyBytes)
        if (slackAssistant) {
          const direct = parseSlackAssistantEvent(body, slackAssistant.appId)
          if (direct.kind === 'challenge' || direct.kind === 'message') {
            if (direct.kind === 'message') store.ingestSlackAssistantMessage(direct.message)
            json(response, 200, direct.kind === 'challenge' ? { challenge: direct.challenge } : { ok: true })
            return
          }
        }
        if (!slackPreviews) { json(response, 200, { ok: true }); return }
        const event = parseSlackLinkEvent(body, slackPreviews.appId, slackPreviews.publicOrigin)
        if (event.kind !== 'event') {
          json(response, 200, event.kind === 'challenge' ? { challenge: event.challenge } : { ignored: true })
          return
        }
        const receipt = store.enqueueSlackLinkPreview(event.event)
        if (event.event.unfurlId && receipt.accepted && !receipt.duplicate) {
          response.once('finish', () => { void store.processSlackLinkPreviews().catch(() => undefined) })
        }
        json(response, 200, receipt)
        return
      }
      if (path === slackTaskCommandPath && request.method === 'POST' && slackTasks) {
        json(response, 200, await handleSlackTaskCommand(request, store, slackTasks))
        return
      }
      const taskLink = request.method === 'GET' && taskLanding.exec(path)
      if (taskLink) {
        const [, taskId, teamId] = taskLink
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
        })
        response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>在 CrewMesh 打开任务</title><style>html{color-scheme:light dark;font-family:system-ui,sans-serif}body{padding:3rem 1.5rem;max-width:38rem;margin:auto;line-height:1.6}a{font-weight:600}</style><main><h1>在 CrewMesh 打开任务</h1><p>登录有权限的团队账号后即可查看。</p><p><a href="${formatTaskDeepLink({ taskId, organizationId: teamId })}">打开桌面应用</a></p></main></html>`)
        return
      }
      const attachmentUrl = new URL(path, 'http://localhost')
      if (request.method === 'GET' && attachmentUrl.pathname === crewMcpOAuthCallbackPath) {
        let connected = false
        try {
          await store.crewServices.completeOAuth(attachmentUrl.searchParams.get('state') ?? '', attachmentUrl.searchParams.get('code') ?? '')
          connected = true
        } catch { /* Callback credentials never appear in the response. */ }
        response.writeHead(connected ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' })
        response.end(connected ? '<!doctype html><meta charset="utf-8"><title>CrewMesh</title><p>MCP 已连接。请返回 CrewMesh。</p>' :
          '<!doctype html><meta charset="utf-8"><title>CrewMesh</title><p>授权未完成。请返回 CrewMesh 重新连接。</p>')
        return
      }
      if (request.method === 'GET' && [slackWorkspaceOAuthPath, slackIdentityOAuthPath, slackAgentAppOAuthPath, slackOAuthResultPath].includes(attachmentUrl.pathname)) {
        await handleSlackOAuth(attachmentUrl, response, store)
        return
      }
      if (request.method === 'POST' && attachmentUrl.pathname === conversationAttachmentPath) {
        if (request.headers['content-type']?.split(';')[0] !== 'application/octet-stream') {
          json(response, 415, { error: '附件请求格式无效。' })
          return
        }
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const organizationId = attachmentParameter(attachmentUrl, 'organizationId')
        const requestId = attachmentParameter(attachmentUrl, 'requestId')
        const rawName = request.headers['x-crewmesh-file-name']
        if (typeof rawName !== 'string' || rawName.length > 2048) throw new Error('附件名称无效。')
        let name: string
        try { name = decodeURIComponent(rawName) } catch { throw new Error('附件名称无效。') }
        store.checkConversationUpload(token, organizationId)
        json(response, 201, { result: store.stageConversationAttachment(token, organizationId, requestId, name, await readAttachment(request)) })
        return
      }
      const conversationFile = /^\/api\/conversation-attachments\/([a-f0-9-]{36})$/.exec(attachmentUrl.pathname)
      if (request.method === 'GET' && conversationFile) {
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const bytes = store.downloadConversationAttachment(token, attachmentParameter(attachmentUrl, 'organizationId'),
          attachmentParameter(attachmentUrl, 'conversationId'), conversationFile[1])
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.byteLength,
          'Content-Disposition': 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.end(bytes)
        return
      }
      const draftUpload = /^\/api\/task-attachments\/drafts\/([a-z0-9-]{1,128})\/([0-9a-f-]{36})$/i.exec(attachmentUrl.pathname)
      const taskUpload = /^\/api\/tasks\/([a-z0-9-]{1,128})\/attachments$/i.exec(attachmentUrl.pathname)
      const taskDownload = /^\/api\/tasks\/([a-z0-9-]{1,128})\/attachments\/([0-9a-f-]{36})$/i.exec(attachmentUrl.pathname)
      if (request.method === 'POST' && (draftUpload || taskUpload)) {
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') { json(response, 415, { error: '请求格式无效。' }); return }
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const organizationId = attachmentParameter(attachmentUrl, 'organizationId')
        const rawName = request.headers['x-crewmesh-file-name']
        if (typeof rawName !== 'string' || rawName.length > 2048) throw new Error('附件名称无效。')
        let name: string
        try { name = decodeURIComponent(rawName) } catch { throw new Error('附件名称无效。') }
        const target = draftUpload ? { kind: 'draft' as const, spaceId: draftUpload[1], draftId: draftUpload[2] } : { kind: 'task' as const, taskId: taskUpload![1] }
        store.checkTaskAttachmentUpload(token, organizationId, target)
        const bytes = await readAttachment(request)
        json(response, 201, { result: store.uploadTaskAttachment(token, organizationId, target, name, bytes) })
        return
      }
      if (request.method === 'GET' && taskDownload) {
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const organizationId = attachmentParameter(attachmentUrl, 'organizationId')
        const bytes = store.downloadTaskAttachment(token, organizationId, taskDownload[1], taskDownload[2])
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.byteLength, 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.end(bytes)
        return
      }
      if (request.method === 'POST' && attachmentUrl.pathname === '/api/task-comment-attachments/stage') {
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') { json(response, 415, { error: '请求格式无效。' }); return }
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const organizationId = attachmentParameter(attachmentUrl, 'organizationId'), taskId = attachmentParameter(attachmentUrl, 'taskId')
        const rawName = request.headers['x-crewmesh-file-name']
        if (typeof rawName !== 'string' || rawName.length > 2048) throw new Error('附件名称无效。')
        let name: string
        try { name = decodeURIComponent(rawName) } catch { throw new Error('附件名称无效。') }
        store.checkTaskCommentAttachmentUpload(token, organizationId, taskId)
        const bytes = await readAttachment(request)
        json(response, 201, { result: store.stageTaskCommentAttachment(token, organizationId, taskId, name, bytes) })
        return
      }
      const attachmentDownload = /^\/api\/task-comment-attachments\/([a-f0-9-]{36})$/i.exec(attachmentUrl.pathname)
      if (request.method === 'GET' && attachmentDownload) {
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const organizationId = attachmentParameter(attachmentUrl, 'organizationId'), taskId = attachmentParameter(attachmentUrl, 'taskId'), commentId = attachmentParameter(attachmentUrl, 'commentId')
        const bytes = store.downloadTaskCommentAttachment(token, organizationId, taskId, commentId, attachmentDownload[1])
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.byteLength, 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.end(bytes)
        return
      }
      const crewFile = /^\/api\/crew-artifacts\/([a-f0-9-]{36})$/i.exec(attachmentUrl.pathname)
      if (request.method === 'GET' && crewFile) {
        const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const bytes = store.downloadCrewArtifact(token, attachmentParameter(attachmentUrl, 'organizationId'), attachmentParameter(attachmentUrl, 'conversationId'), crewFile[1])
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.byteLength, 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.end(bytes)
        return
      }
      if (path.startsWith(githubTaskWebhookPath)) {
        await handleGitHubTaskWebhook(request, response, store, path)
        return
      }
      if (attachmentUrl.pathname.startsWith(buglyWebhookPath)) {
        await handleBuglyWebhook(request, response, store, attachmentUrl)
        return
      }
      if (attachmentUrl.pathname.startsWith(gitLabWebhookPath)) {
        await handleGitLabWebhook(request, response, store, attachmentUrl.pathname)
        return
      }
      const repositoryProvider = repositoryWebhookKinds.find(kind => attachmentUrl.pathname.startsWith(repositoryWebhookPaths[kind]))
      if (repositoryProvider) {
        await handleRepositoryWebhook(request, response, store, attachmentUrl.pathname, repositoryProvider)
        return
      }
      if (attachmentUrl.pathname.startsWith(azureWebhookPath)) {
        await handleAzureDevOpsWebhook(request, response, store, attachmentUrl.pathname)
        return
      }
      if (attachmentUrl.pathname.startsWith(tapdWebhookPath)) {
        await handleTapdWebhook(request, response, store, attachmentUrl.pathname)
        return
      }
      if (request.method === 'GET' && attachmentUrl.pathname === azureOAuthCallbackPath) {
        const authorized = await store.completeAzurePersonal(attachmentUrl.searchParams)
        response.writeHead(authorized ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' })
        response.end(authorized
          ? '<!doctype html><meta charset="utf-8"><title>Azure 账户已连接</title><h1>Azure 账户已连接</h1><p>可以返回 CrewMesh。</p>'
          : '<!doctype html><meta charset="utf-8"><title>Azure 授权未完成</title><h1>Azure 授权未完成</h1><p>请返回 CrewMesh 检查账户并重试。</p>')
        return
      }
      if (request.method === 'GET' && (path === machineEventsPath || path.startsWith(executionEventsPath + '?'))) {
        const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(request.headers.authorization ?? '')?.[1]
        if (!token) throw new AuthenticationError('凭据无效。')
        const observe = (changed: () => void) => store.observeCommits(changed)
        if (path === machineEventsPath) streamTeamEvents(response, observe, () => store.machineQueueEvent(token))
        else {
          const organizations = new URLSearchParams(path.slice(executionEventsPath.length + 1)).getAll('organization')
          if (organizations.length !== 1 || !/^[\w-]{1,128}$/.test(organizations[0])) throw new WebhookRequestError(400, '组织无效。')
          streamTeamEvents(response, observe, () => store.executionEvent(token, organizations[0]))
        }
        return
      }
      if (request.method === 'POST' && (path === '/api/machines/enroll' || path === '/api/machines/presence' || path === machineConversationPresencePath)) {
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          json(response, 415, { error: '请求格式无效。' })
          return
        }
        if (path === '/api/machines/enroll') json(response, 201, store.enrollMachine(await readBody(request, 4 * 1024)))
        else {
          const token = /^Bearer (mach_[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
          if (!token) throw new MachineAuthorizationError('机器凭据无效。')
          json(response, 200, store.machineHeartbeat(token, await readBody(request, path === machineConversationPresencePath ? 256 * 1024 : 4 * 1024)))
        }
        return
      }
      if (request.method === 'POST' && ['/api/machines/runs/claim', '/api/machines/runs/claim-with-policy', machineSkillClaimPath, machineSkillReadPath, machineExecutionClaimPath, machineWorkspaceClaimPath, machineCrewFileReadPath, managedCrewClaimPath, managedCrewToolPath, machineConversationClaimPath, machineConversationAttachmentPath,
        machineConfiguredConversationClaimPath, machineConversationApprovalPath, machineConversationTaskCliPath, pairedRunProgressPath, '/api/machines/runs/defer', '/api/machines/runs/renew', '/api/machines/runs/finish'].includes(path)) {
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { json(response, 415, { error: 'Invalid content type' }); return }
        const token = /^Bearer (mach_[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
        if (!token) throw new MachineAuthorizationError('Invalid machine token')
        const body = await readBody(request, path === pairedRunProgressPath ? pairedRunProgressBodyLimit : 256 * 1024)
        const result = path === machineSkillReadPath ? store.readMachineSkillPackage(token, body)
          : path === machineCrewFileReadPath ? store.readMachineCrewFile(token, body)
          : path === managedCrewToolPath ? await store.crewServices.machineTool(token, body)
          : path === machineConversationAttachmentPath ? store.readMachineConversationAttachment(token, body)
          : path === machineConversationTaskCliPath ? store.machineConversationTaskCli(token, body)
          : path === machineConversationApprovalPath ? store.machineConversationApproval(token, body)
          : path === pairedRunProgressPath ? store.updatePairedRunProgress(token, body)
          : path === machineConfiguredConversationClaimPath ? store.claimMachineRun(token, body, true, true, true, true, true, true)
          : path === machineConversationClaimPath ? store.claimMachineRun(token, body, true, true, true, true, true)
          : path === managedCrewClaimPath ? store.claimMachineRun(token, body, true, true, true, true)
          : path === machineExecutionClaimPath || path === machineWorkspaceClaimPath ? store.claimMachineRun(token, body, true, true, path === machineWorkspaceClaimPath)
          : path === machineSkillClaimPath || path.endsWith('/claim-with-policy') ? store.claimMachineRun(token, body, path === machineSkillClaimPath)
          : path.endsWith('/claim') ? store.claimMachineRun(token) : path.endsWith('/defer') ? store.deferMachineRun(token, body)
          : path.endsWith('/renew') ? store.renewMachineRun(token, body) : store.finishMachineRun(token, body)
        json(response, 200, result); return
      }
      if (request.method === 'GET' && path === '/api/cli/spaces') {
        const token = /^Bearer (pat_[A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        json(response, 200, store.listPersonalCliSpaces(token))
        return
      }
      if (request.method === 'POST' && path === '/api/tasks') {
        const token = /^Bearer (pat_[A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1]
        if (!token) throw new AuthenticationError('令牌无效或已过期。')
        if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          json(response, 415, { error: '请求格式无效。' })
          return
        }
        const result = store.createPersonalTask(token, await readBody(request))
        json(response, result.replayed ? 200 : 201, result)
        return
      }
      if (request.method === 'GET' && (path === '/api/tasks' || path.startsWith('/api/tasks?'))) {
        const url = new URL(path, 'http://localhost')
        const token = /^Bearer (pat_[A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
        const organizationId = url.searchParams.get('organizationId') ?? ''
        const spaceId = url.searchParams.get('spaceId') ?? ''
        const after = url.searchParams.get('after') ?? '0'
        if (!/^\d{1,15}$/.test(after)) { json(response, 400, { error: '任务分页游标无效。' }); return }
        json(response, 200, store.readPersonalTasks(token, organizationId, spaceId, Number(after)))
        return
      }
      if (path.startsWith(automationWebhookPath)) {
        await handleAutomationWebhook(request, response, store, path)
        return
      }
      if (path.startsWith(taskWebhookPath) || path.startsWith(slackTaskWebhookPath) || path.startsWith(slackAgentWebhookPath)) {
        await handleTaskWebhook(request, response, store, path)
        return
      }
      if (request.method === 'GET' && /^\/share\/[A-Za-z0-9_-]{32}$/.test(path)) {
        const share = store.readShare(path.slice('/share/'.length))
        response.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        })
        response.end(`${share.title}\n\n${share.text}`)
        return
      }
      const skillUpload = path === sharedSkillUploadPath
      if (request.method !== 'POST' || (path !== '/api/workspace' && !skillUpload)) {
        json(response, 404, { error: '接口不存在。' })
        return
      }
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
        json(response, 415, { error: '请求格式无效。' })
        return
      }
      const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
      if (skillUpload && !token) throw new AuthenticationError('登录已失效，请重新登录。')
      const { method, organizationId, input } = await readBody(request, skillUpload ? maxSharedSkillUploadBytes : maxRequestBytes)
      if (skillUpload && (method !== 'command' || input?.type !== 'spaceSkill.upload')) {
        json(response, 400, { error: '技能上传请求无效。' })
        return
      }
      let result: unknown
      switch (method) {
        case 'authenticate': {
          const finish = admitAuthentication(request, response)
          if (!finish) return
          try { result = await store.authenticate(input) } finally { finish() }
          break
        }
        case 'cli.spaces': result = store.listSessionCliSpaces(token); break
        case 'cli.tasks': result = store.readSessionCliTasks(token, organizationId, input?.spaceId, input?.after); break
        case 'cli.createTask': result = store.createSessionCliTask(token, input); break
        case 'logout': store.logout(token); break
        case 'deleteAccount': {
          const finish = admitAuthentication(request, response)
          if (!finish) return
          try { result = await store.deleteAccount(token, input) } finally { finish() }
          break
        }
        case 'onboardingEvidence': result = store.onboardingEvidence(token); break
        case 'snapshot': {
          const view = store.snapshot(token, organizationId)
          if (slackTasks) view.slackTaskAssistant = { requestUrl: slackTasks.publicOrigin + slackTaskCommandPath }
          if (slackPreviews) view.slackLinkPreviews = { eventUrl: slackPreviews.publicOrigin + slackLinkPreviewPath,
            domain: new URL(slackPreviews.publicOrigin).hostname, composerReady: view.slackWorkspace?.workspace?.composerPreviews === true }
          result = view
          break
        }
        case 'registerMachine': result = store.registerMachine(token, organizationId, input); break
        case 'command': {
          if (input?.type === 'profile.loginEmail.requestCode' || input?.type === 'profile.loginEmail.confirm') {
            const finish = admitAuthentication(request, response)
            if (!finish) return
            try { result = await store.loginEmailCommand(token, input) } finally { finish() }
            break
          }
          if (isGitLabCommand(input)) {
            result = await store.gitLabCommand(token, organizationId, input)
            break
          }
          if (isAzureDevOpsCommand(input)) {
            result = await store.azureDevOpsCommand(token, organizationId, input)
            break
          }
          if (isTapdCommand(input)) {
            result = await store.tapdCommand(token, organizationId, input)
            break
          }
          if (isEmailNotificationCommand(input)) {
            result = await store.emailNotificationCommand(token, input)
            break
          }
          if (input?.type === 'slack.identity.signin') {
            const finish = input.enabled === true ? admitAuthentication(request, response) : undefined
            if (input.enabled === true && !finish) return
            try { result = await store.slackSignInConsent(token, organizationId, input) }
            finally { finish?.() }
            break
          }
          if (input?.type === 'slack.identity.start' || input?.type === 'slack.identity.cancel' || input?.type === 'slack.identity.disconnect') {
            result = store.slackIdentityCommand(token, organizationId, input)
            break
          }
          if (input?.type === 'slack.workspace.start' || input?.type === 'slack.workspace.refresh' || input?.type === 'slack.workspace.cancel' || input?.type === 'slack.workspace.disconnect') {
            result = store.slackWorkspaceCommand(token, organizationId, input)
            break
          }
          if (input?.type === 'slack.agent.configureReplies' || input?.type === 'slack.agent.disableReplies' || input?.type === 'slack.agent.sendReply') {
            result = await store.slackAgentReplyCommand(token, organizationId, input)
            break
          }
          if (input?.type === 'slack.agent.loadHistory') {
            result = await store.slackAgentHistoryCommand(token, organizationId, input)
            break
          }
          if (input?.type === 'slack.agent.app.create' || input?.type === 'slack.agent.app.configureEvents' || input?.type === 'slack.agent.app.install' || input?.type === 'slack.agent.app.abandon') {
            result = await store.slackAgentAppCommand(token, organizationId, input)
            break
          }
          if (input?.type === 'githubIdentity.start' || input?.type === 'githubIdentity.poll' ||
            input?.type === 'githubIdentity.cancel' || input?.type === 'githubIdentity.disconnect') {
            result = await store.githubIdentityCommand(token, organizationId, input)
            break
          }
          if (input?.type === 'githubTasks.verifyApp') {
            result = await store.verifyGitHubApp(token, organizationId, input.repository)
            break
          }
          if (input?.type === 'organization.invite' && input.deliverEmail !== undefined && typeof input.deliverEmail !== 'boolean') throw new Error('邮件投递选项无效。')
          if (input?.type === 'organization.invite' && input.deliverEmail && (typeof input.email !== 'string' || !input.email.trim())) throw new Error('邮件邀请需要受邀者邮箱。')
          const commandResult = store.command(token, organizationId, input)
          if (input?.type === 'organization.invite' && input.deliverEmail && commandResult.id && commandResult.code) {
            const invitationView = store.snapshot(token, organizationId)
            const language = invitationView.organizations.find(item => item.id === invitationView.organizationId)?.defaultLanguage
            commandResult.delivery = await deliverInvitation({ id: commandResult.id, code: commandResult.code, email: input.email.trim().toLowerCase(), language })
          }
          result = commandResult
          break
        }
        case 'saveAgent': result = store.saveAgent(token, organizationId, input); break
        case 'beginTurn': result = store.beginTurn(token, organizationId, input); break
        case 'beginCrewDelegate': result = store.beginCrewDelegate(token, input); break
        case 'finishCrewDelegate': store.finishCrewDelegate(token, input); break
        case 'checkRun': result = store.checkRun(token, input?.conversationId, input?.lease); break
        case 'cliRunSpaces': result = store.cliRunSpaces(token, input?.conversationId, input?.lease, input?.spaceId); break
        case 'listCliRunTasks': result = store.listCliRunTasks(token, input?.conversationId, input?.lease, input?.organizationId, input?.spaceId, input?.after); break
        case 'createCliRunTask': result = store.createCliRunTask(token, input?.conversationId, input?.lease, input?.request); break
        case 'finishTurn':
          store.finishTurn(token, input)
          if (slackAssistant) response.once('finish', () => { void store.processSlackAssistantReplies().catch(() => undefined) })
          break
        default: throw new Error('工作台操作无效。')
      }
      json(response, 200, { result })
    } catch (error) {
      if (response.headersSent || response.destroyed) return
      const message = error instanceof Error && !(error instanceof SyntaxError || error instanceof TypeError || 'code' in error)
        ? error.message : '团队服务无法处理此请求。'
      json(response, error instanceof WorkspacePersistenceError ? 503 : error instanceof WebhookRequestError ? error.status : error instanceof AuthenticationError || error instanceof MachineAuthorizationError ? 401 : request.method === 'GET' ? 404 : 400, { error: message })
    }
  })
  let timer: ReturnType<typeof setInterval> | undefined
  let stopIterationMaintenance: (() => void) | undefined
  let stopMachineDeadlines: (() => void) | undefined
  let stopManagedCrew: (() => void) | undefined
  server.on('listening', () => {
    stopIterationMaintenance = startIterationMaintenance(store, iterationMaintenance)
    stopMachineDeadlines = store.scheduleMachineDeadlines()
    stopManagedCrew = store.crewServices.start()
    timer = setInterval(() => {
      store.maintainConversationAttachments()
      void store.processGitHubJobs().catch(() => undefined)
      void store.processBuglyWritebacks().catch(() => undefined)
      void store.processGitLabJobs().catch(() => undefined)
      void store.processAzureDevOpsJobs().catch(() => undefined)
      void store.processTapdJobs().catch(() => undefined)
      void store.processEmailNotifications().catch(() => undefined)
      if (slackPreviews) void store.processSlackLinkPreviews().catch(() => undefined)
      if (slackAssistant) void store.processSlackAssistantReplies().catch(() => undefined)
    }, 1000)
    timer.unref()
  })
  server.on('close', () => { if (timer) clearInterval(timer); stopIterationMaintenance?.(); stopMachineDeadlines?.(); stopManagedCrew?.() })
  return server
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.CREWMESH_TEAM_PORT ?? 4718)
  const host = process.env.CREWMESH_TEAM_HOST ?? '127.0.0.1'
  const attachmentDirectory = resolve(process.env.CREWMESH_FILES_DIR ?? 'team-data')
  const connectionString = process.env.CREWMESH_DATABASE_URL || process.env.DATABASE_URL
  if (!connectionString && !process.env.PGHOST) {
    throw new Error('请设置 CREWMESH_DATABASE_URL，或用 Docker Compose 启动 PostgreSQL 团队服务。')
  }
  const storage = { attachmentDirectory, persistence: new PostgresStatePersistence(connectionString) }
  const slackTasks = slackTaskHttpConfig()
  const slackDomain = slackTasks ? new URL(slackTasks.publicOrigin).hostname : ''
  const slackPreviews = slackTasks && slackDomain.includes('.') && !isIP(slackDomain) && process.env.CREWMESH_SLACK_LINK_PREVIEWS === '1'
    ? createSlackLinkPreviewProvider(slackTasks.publicOrigin) : undefined
  const slackAssistant = process.env.CREWMESH_SLACK_ASSISTANT_DMS === '1' ? slackTasks : undefined
  const store = new TeamStore(storage, {
    app: createGitHubAppProvider(), users: createGitHubUserAuth(), publicUrl: process.env.CREWMESH_GITHUB_PUBLIC_URL,
  }, createSlackAgentReplyProvider(), createSlackWorkspaceOAuth(process.env, fetch, slackTasks?.appId, !!slackPreviews, !!slackPreviews, !!slackAssistant),
  createSlackIdentityProvider(), slackPreviews, createSlackAgentAppProvider(), slackAssistant, process.env.CREWMESH_SLACK_SIGNIN === '1', createNotificationEmailSender(),
  { publicUrl: process.env.CREWMESH_BUGLY_PUBLIC_URL, provider: createBuglyProvider() }, { publicUrl: process.env.CREWMESH_GITLAB_PUBLIC_URL, api: createGitLabApi() },
  { publicUrl: process.env.CREWMESH_AZURE_PUBLIC_URL, tokenKey: process.env.CREWMESH_AZURE_TOKEN_KEY, api: createAzureDevOpsApi() },
  { publicUrl: process.env.CREWMESH_TAPD_PUBLIC_URL, tokenKey: process.env.CREWMESH_TAPD_TOKEN_KEY, api: createTapdApi() })
  const server = createTeamServer(store, undefined, slackTasks, slackPreviews ? slackTasks : undefined, undefined, slackAssistant)
  server.listen(port, host, () => process.stdout.write(`CrewMesh team server listening on ${host}:${port}\n`))
  const stop = () => {
    server.close(() => store.close())
    server.closeAllConnections()
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

