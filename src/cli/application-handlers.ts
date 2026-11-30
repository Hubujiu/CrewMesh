import { channels } from '../shared/application-api'
import type {
  AgentInput, LocalStorageInfo, SendInput, SlashCommandsQuery, WorkspaceConnectionChoices,
  TemplateAgentDraft,
} from '../shared/application-api'
import { commentAttachmentDownloadName, readTaskCommentFile, saveTaskCommentFile } from '../main/task-comment-files'
import { open, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { formatLocalTextAttachment } from '../shared/assistant'
import { maxTaskAttachmentBytes, maxTaskAttachments, maxTaskCommentAttachmentBytes, maxTaskCommentAttachments } from '../shared/project'
import { maxConversationAttachmentBytes, maxConversationAttachments } from '../shared/conversation-execution'
import type { TaskAttachment, TaskAttachmentTarget } from '../shared/project'
import { machineDataDirectory } from '../core/machine-proxy-storage'
import { callAssistantInContext, createAssistantClient } from '../core/assistant-client'
import type { CorePeer } from '../core/protocol.ts'
import type { ManagedCleanupFilter } from '../shared/managed-storage'
import type { StorageLocation } from '../shared/storage-location'
import { formatInvitationLink } from '../shared/invitation-link'
import { isWindowTheme } from '../shared/appearance'
import type {
  AccessMode, CodexApprovalSubmission, CodexUserInputSubmission, GitAuthorSettings, RuntimeWorkspace,
  VariantLocalField, WorkspaceScope,
} from '../shared/assistant'
import type { CodexRuntimeSettingsInput } from '../shared/codex-launch'
import type { MachineRuntimeProfileCommand } from '../shared/machine-runtime-profiles'
import type { AgentLocalRuntimeInput } from '../shared/agent-local-runtime'
import type { NotificationChannel } from '../shared/notification-preferences'
import type { MarketSkillReference, SkillHubQuery, SpaceSkillInput } from '../shared/ecosystem'
import type { GrokUpdateMode } from '../shared/grok-market'
import type { AccountCommand, WorkspaceCommand } from '../shared/workspace'
import { errorText } from '../main/error-text'

import { homedir } from 'node:os'
import { parseWorkspaceConnection } from '../main/workspace-connections'
import type { ApplicationOpen, SurfaceCall } from './presentation'

export function createApplicationHandlers(peer: Pick<CorePeer, 'call'>, profileDirectory: string, surface: SurfaceCall, options: ApplicationOpen) {
  const service = createAssistantClient(peer)
  const documents = options.documents ?? join(homedir(), 'Documents')
  const downloads = options.downloads ?? join(homedir(), 'Downloads')
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  function handle<Args extends unknown[]>(channel: string, callback: (...args: Args) => unknown) {
    handlers.set(channel, (...args) => callback(...args as Args))
  }
  handle(channels.checkForUpdates, () => peer.call('app.updates'))
  handle(channels.workspaceDeepLinkDrain, () => surface('takeDeepLinks'))
  handle(channels.workspaceConnections, () => peer.call('workspace.connections'))
  handle(channels.selectWorkspaceConnection, async (address: unknown) => {
    const { server, invitation } = parseWorkspaceConnection(address)
    const { current } = await peer.call<WorkspaceConnectionChoices>('workspace.connections')
    const link = invitation && formatInvitationLink(invitation)
    if (server === current) {
      if (link) await surface('queueDeepLink', link)
      return 'opened'
    }
    await peer.call('workspace.switch', server)
    await surface('restart', link)
    return 'restarting'
  })
  handle(channels.networkProxySettings, () => peer.call('network.get'))
  handle(channels.setNetworkProxySettings, (input: unknown) => peer.call('network.set', input))
  handle(channels.testNetworkProxySettings, (input: unknown) => peer.call('network.test', input))
  handle(channels.machineDaemonStatus, () => peer.call('machine.daemonStatus'))
  handle(channels.connectLocalMachine, () => peer.call('machine.connectLocal'))
  handle(channels.setMachineDaemonSettings, (input: unknown) => peer.call('machine.daemonSettings', input))
  handle(channels.setMachineRunnerEnabled, (input: unknown) => peer.call('machine.runner', input))
  handle(channels.controlMachineDaemon, (action: unknown) => peer.call('machine.daemonControl', action))
  handle(channels.machineDaemonLogs, () => peer.call('machine.daemonLogs'))
  handle(channels.machineProxySettings, () => peer.call('machine.proxy'))
  handle(channels.setMachineProxySettings, (input: unknown) => peer.call('machine.setProxy', input))
  handle(channels.setLocalExecutionEnabled, (enabled: boolean) => service.setLocalExecutionEnabled(enabled))
  handle(channels.setLocalRunPolicy, (input: unknown) => service.setLocalRunPolicy(input))
  handle(channels.cancelLocalRun, (requestId: unknown) => service.cancelLocalRun(requestId))
  handle(channels.setWindowTheme, (theme: unknown) => {
    if (!isWindowTheme(theme)) throw new Error('主题选项无效。')
    return surface('setWindowTheme', theme)
  })
  handle(channels.snapshot, () => service.snapshot())
  handle(channels.refreshWorkspace, (requireLatest?: unknown) => service.refreshWorkspace(requireLatest === true))
  handle(channels.setNotificationChannel, (channel: NotificationChannel, categories: unknown) => peer.call('notification.set', channel, categories))
  handle(channels.testNotification, (channel: Exclude<NotificationChannel, 'inbox'>) => peer.call('notification.test', channel))
  handle(channels.accountCommand, (command: AccountCommand) => service.accountCommand(command))
  handle(channels.slackSignInAvailable, () => service.slackSignInAvailable())
  handle(channels.startSlackSignIn, () => service.startSlackSignIn())
  handle(channels.cancelSlackSignIn, () => service.cancelSlackSignIn())
  handle(channels.setBuiltInAssistantInstructions, (instructions: unknown, identity: unknown) => service.setBuiltInAssistantInstructions(instructions, identity))
  handle(channels.setBuiltInAssistantProfile, (spaceId: unknown, profile: unknown) => service.setBuiltInAssistantProfile(spaceId, profile))
  handle(channels.setBuiltInAssistantWorkspace, (spaceId: unknown, workspace: unknown) => service.setBuiltInAssistantWorkspace(spaceId, workspace))
  handle(channels.setBuiltInAssistantRuntime, (runtime: unknown) => service.setBuiltInAssistantRuntime(runtime))
  handle(channels.setBuiltInAssistantSettings, (settings: unknown) => service.setBuiltInAssistantSettings(settings))
  handle(channels.setBuiltInAssistantKnowledge, (spaceId: unknown, documentIds: unknown) => service.setBuiltInAssistantKnowledge(spaceId, documentIds))
  handle(channels.workspaceCommand, (command: WorkspaceCommand) => service.workspaceCommand(command))
  handle(channels.previewJira, (project: string, cursor: string | null) => service.previewJira(project, cursor))
  handle(channels.githubRepositories, (page: number) => service.githubRepositories(page))
  handle(channels.setJiraConnection, (input: unknown) => service.setJiraConnection(input))
  handle(channels.verifyJiraConnection, () => service.verifyJiraConnection())
  handle(channels.setGitHubConnection, (token: string | null) => service.setGitHubConnection(token))
  handle(channels.githubIssues, (repository: string, page: number) => service.githubIssues(repository, page))
  handle(channels.setLinearConnection, (input: unknown) => service.setLinearConnection(input))
  handle(channels.linearCredentialName, () => service.linearCredentialName())
  handle(channels.previewTapdWorkbook, (input: unknown) => peer.call('tapd.previewWorkbook', input))
  handle(channels.previewLinear, (cursor: string | null, projectId?: string) => service.previewLinear(cursor, projectId))
  handle(channels.linearProjects, (cursor: string | null) => service.linearProjects(cursor))
  handle(channels.selectOrganization, (id: string) => service.selectOrganization(id))
  handle(channels.canOpenDocumentLink, (organizationId: unknown, documentId: unknown) => service.canOpenDocumentLink(organizationId, documentId))
  handle(channels.copyText, async (value: string) => {
    await service.requireContext()
    if (typeof value !== 'string' || value.length > 2_000_000) throw new Error('复制内容无效。')
    await surface('copyText', value)
  })
  handle(channels.saveTextFile, async (kind: string, content: string) => {
    const context = await service.context()
    await service.requireContext(context)
    const formats = new Map([
      ['tasks', { extension: 'json', name: 'crewmesh-tasks' }],
      ['markdown', { extension: 'md', name: 'document' }],
      ['text', { extension: 'txt', name: 'document' }],
      ['csv', { extension: 'csv', name: 'table' }],
      ['conversation', { extension: 'json', name: 'crewmesh-conversation' }],
    ])
    const format = formats.get(kind)
    if (!format || typeof content !== 'string' || Buffer.byteLength(content) > 5 * 1024 * 1024) throw new Error('导出内容过大或格式无效。')
    const result = await surface('saveDialog', {
      title: '保存导出文件',
      defaultPath: join(downloads, `${format.name}.${format.extension}`),
      filters: [{ name: format.extension.toUpperCase(), extensions: [format.extension] }],
    })
    if (result.canceled || !result.filePath) return false
    await service.requireContext(context)
    await writeFile(result.filePath, content, 'utf8')
    return true
  })
  handle(channels.checkCodex, () => service.checkCodex())
  handle(channels.checkCopilot, () => service.checkCopilot())
  handle(channels.checkAdditionalRuntime, (runtime: 'pi' | 'antigravity') => service.checkAdditionalRuntime(runtime))
  handle(channels.setAntigravityExecutable, (path: string | null) => service.setAntigravityExecutable(path))
  handle(channels.setPiDefaultModel, (model: string | null) => service.setPiDefaultModel(model))
  handle(channels.setCopilotRuntimeSettings, (input: CodexRuntimeSettingsInput) => service.setCopilotRuntimeSettings(input))
  handle(channels.testCopilotRuntime, () => service.testCopilotRuntime())
  handle(channels.setCodexRuntimeSettings, (input: CodexRuntimeSettingsInput) => service.setCodexRuntimeSettings(input))
  handle(channels.machineRuntimeProfileCommand, (command: MachineRuntimeProfileCommand) => service.machineRuntimeProfileCommand(command))
  handle(channels.chooseMachineRuntimeExecutable, async () => {
    const result = await surface('openDialog', {
      title: '选择 Runtime 启动程序',
      properties: ['openFile'],
      ...(process.platform === 'win32' ? { filters: [{ name: 'Windows 启动程序', extensions: ['exe', 'cmd', 'bat', 'com'] }, { name: '所有文件', extensions: ['*'] }] } : {}),
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  handle(channels.setAgentLocalRuntime, (id: string, input: AgentLocalRuntimeInput) => service.setAgentLocalRuntime(id, input))
  handle(channels.testCodexRuntime, () => service.testCodexRuntime())
  handle(channels.localMachineInfo, (probe?: boolean) => peer.call('machine.info', probe))
  handle(channels.localStorageInfo, async (useLastMeasurement?: boolean) => {
    const [info, cacheSize] = await Promise.all([
      peer.call<Omit<LocalStorageInfo, 'cacheBytes'>>('storage.info', useLastMeasurement === true),
      peer.call<number>('browser.cacheSize').catch(() => undefined),
    ])
    const validBrowserCache = typeof cacheSize === 'number' && Number.isSafeInteger(cacheSize) && cacheSize >= 0
    return {
      ...info, cacheBytes: validBrowserCache ? cacheSize : 0,
      device: info.device && { ...info.device, ...(validBrowserCache ? {} : { browserCacheIncomplete: true }) },
    }
  })
  handle(channels.openProfileFolder, async () => {
    const { home, path } = await peer.call<StorageLocation>('storage.location')
    const error = await surface('openPath', home ?? path)
    if (error) throw new Error(error)
  })
  handle(channels.storageLocation, () => peer.call('storage.location'))
  handle(channels.chooseStorageLocation, async () => {
    const context = await service.context()
    await service.requireContext(context)
    const result = await surface('openDialog', { title: '选择新的应用数据位置', properties: ['openDirectory', 'createDirectory'] })
    await service.requireContext(context)
    return result.canceled || !result.filePaths[0] ? null : peer.call('storage.previewMove', result.filePaths[0], context)
  })
  handle(channels.moveStorageLocation, async (token: string) => {
    await peer.call('storage.move', token)
    await surface('restart')
  })
  handle(channels.clearBrowserCache, () => peer.call('browser.clearCache'))
  handle(channels.browserCacheCleanup, () => peer.call('browser.cleanupSettings'))
  handle(channels.setBrowserCacheCleanup, (input: unknown) => peer.call('browser.setCleanupSettings', input))
  handle(channels.previewManagedCleanup, (input: ManagedCleanupFilter) => peer.call('storage.previewCleanup', input))
  handle(channels.applyManagedCleanup, (token: string) => peer.call('storage.applyCleanup', token))
  handle(channels.previewFullManagedCleanup, () => peer.call('storage.previewFullCleanup'))
  handle(channels.applyFullManagedCleanup, (input: { token?: unknown; confirm?: unknown }) => peer.call('storage.applyFullCleanup', input))
  handle(channels.managedStoragePolicy, () => peer.call('storage.policy'))
  handle(channels.setManagedStoragePolicy, (input: unknown) => peer.call('storage.setPolicy', input))
  handle(channels.clearRuntimeWorkspace, () => service.setRuntimeWorkspace(null))
  handle(channels.runtimeCatalog, (workspace?: RuntimeWorkspace) => service.runtimeCatalog(workspace))
  handle(channels.slashCommands, (query: SlashCommandsQuery) => service.slashCommands(query))
  handle(channels.runtimeMcp, (workspace?: RuntimeWorkspace) => service.runtimeMcp(workspace))
  handle(channels.previewCodexSkillImport, (spaceId: string, paths: string[], source?: import('../shared/assistant').SkillSourceRuntime) => service.previewCodexSkillImport(spaceId, paths, source))
  handle(channels.importCodexSkills, (spaceId: string, source?: import('../shared/assistant').SkillSourceRuntime) => service.importCodexSkills(spaceId, source))
  handle(channels.runtimeSkills, (workspace?: RuntimeWorkspace, source?: import('../shared/assistant').SkillSourceRuntime) => service.runtimeSkills(workspace, source))
  handle(channels.restoreConversationContext, (conversationId: string) => service.restoreConversationContext(conversationId))
  handle(channels.autoCompactionLimit, (conversationId: string) => service.autoCompactionLimit(conversationId))
  handle(channels.send, (input: SendInput) => service.send(input))
  handle(channels.answerCodexUserInput, (input: CodexUserInputSubmission) => service.answerCodexUserInput(input))
  handle(channels.answerCodexApproval, (input: CodexApprovalSubmission) => service.answerCodexApproval(input))
  handle(channels.setConversationCollaborationMode, (id: string, mode: unknown) => service.setConversationCollaborationMode(id, mode))
  handle(channels.setConversationModel, (id: string, modelId?: unknown, options?: unknown) => service.setConversationModel(id, modelId, options))
  handle(channels.saveAgent, (id: string | null, input: AgentInput) => service.saveAgent(id, input))
  handle(channels.createTemplateAgent, (templateId: string, requestId: string, draft: TemplateAgentDraft) => service.createTemplateAgent(templateId, requestId, draft))
  handle(channels.compactConversation, (conversationId: string) => service.compactConversation(conversationId))
  handle(channels.setConversationAccess, (conversationId: string, access: AccessMode) => service.setConversationAccess(conversationId, access))
  handle(channels.stop, (conversationId?: string) => service.stop(conversationId))
  handle(channels.chooseWorkspace, async (scope: WorkspaceScope) => {
    const context = await service.context()
    await service.requireContext(context)
    const snapshot = await service.snapshot()
    const english = snapshot.account.current?.uiLanguage === 'en'
    const titles = {
      conversation: english ? 'Choose a working folder for this conversation' : '指定这次会话的工作目录',
      runtime: english ? 'Choose the default Codex working folder' : '设置 Codex 默认工作目录',
      assistant: english ? 'Choose the default workspace assistant folder' : '设置空间小助手默认工作目录',
      git: english ? 'Choose a Git repository folder' : '选择 Git 仓库目录',
    }
    if (!Object.hasOwn(titles, scope)) throw new Error(english ? 'Invalid working folder scope.' : '目录设置范围无效。')
    const result = await surface('openDialog', {
      title: titles[scope],
      defaultPath: snapshot.runtime.workspace ?? documents,
      properties: ['openDirectory'],
    })
    const cwd = result.filePaths[0]
    if (result.canceled || !cwd) return null
    await callAssistantInContext(peer, context, scope === 'runtime' ? 'setRuntimeWorkspace' : 'rememberWorkspaceChoice', cwd)
    return cwd
  })
  handle(channels.validateGitRepository, (path: string) => service.validateGitRepository(path))
  handle(channels.setGitAuthorSettings, (spaceId: string | undefined, author: GitAuthorSettings) => service.setGitAuthorSettings(spaceId, author))
  handle(channels.setSpaceGitRepository, (spaceId: string, path: string | null) => service.setSpaceGitRepository(spaceId, path))
  handle(channels.setVariantInheritance, (id: string, field: VariantLocalField, inherit: boolean) => service.setVariantInheritance(id, field, inherit))
  handle(channels.setAgentCodexMcp, (id: string, name: string, enabled: boolean) => service.setAgentCodexMcp(id, name, enabled))
  handle(channels.chooseImages, async () => {
    const context = await service.context()
    await service.requireContext(context)
    const result = await surface('openDialog', {
      title: '添加图片', properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    })
    await service.requireContext(context)
    return result.canceled ? null : callAssistantInContext(peer, context, 'pickImages', result.filePaths)
  })
  async function chooseAttachmentFiles(options: {
    context: string; title: string; remaining: number; maximumBytes: number; limitError: string; readError?: string
    upload: (name: string, bytes: Uint8Array) => Promise<TaskAttachment>
  }) {
    const { context, title, remaining, maximumBytes, limitError, upload } = options
    const result = await surface('openDialog', { title, properties: ['openFile', 'multiSelections'] })
    await service.requireContext(context)
    const attachments: TaskAttachment[] = []
    const errors: string[] = []
    if (result.canceled) return { attachments, errors }
    if (result.filePaths.length > remaining) throw new Error(limitError)
    for (const path of result.filePaths) {
      await service.requireContext(context)
      const name = basename(path)
      try {
        const bytes = await readTaskCommentFile(path, maximumBytes)
        await service.requireContext(context)
        attachments.push(await upload(name, bytes))
      } catch (error) {
        await service.requireContext(context)
        const message = (error as NodeJS.ErrnoException)?.code ? options.readError ?? '无法读取此文件。' : errorText(error)
        errors.push(`${name} · ${message}`)
      }
    }
    return { attachments, errors }
  }

  async function saveAttachment(context: string, title: string, name: string, load: () => Promise<Uint8Array>) {
    const result = await surface('saveDialog', {
      title, defaultPath: join(downloads, commentAttachmentDownloadName(name)),
    })
    if (result.canceled || !result.filePath) return false
    await service.requireContext(context)
    const bytes = await load()
    await saveTaskCommentFile(result.filePath, bytes, () => service.requireContext(context))
    return true
  }

  handle(channels.chooseConversationAttachments, async (remaining: number) => {
    const context = await service.context()
    await service.requireContext(context)
    if (!Number.isInteger(remaining) || remaining < 1 || remaining > maxConversationAttachments) throw new Error('会话附件数量无效。')
    return chooseAttachmentFiles({ context, remaining, title: '添加会话文件', maximumBytes: maxConversationAttachmentBytes,
      limitError: '每条消息最多添加 4 个文件。', upload: (name, bytes) => callAssistantInContext(peer, context, 'addConversationUpload', name, bytes) })
  })
  handle(channels.downloadConversationAttachment, async (conversationId: string, attachmentId: string) => {
    const context = await service.context()
    await service.requireContext(context)
    const file = await callAssistantInContext(peer, context, 'conversationAttachment', conversationId, attachmentId)
    return saveAttachment(context, '保存会话附件', file.name, () => callAssistantInContext(peer, context, 'loadConversationAttachment', conversationId, attachmentId))
  })

  handle(channels.chooseTaskCommentAttachments, async (taskId: string, remaining: number) => {
    const context = await service.context()
    const english = (await service.snapshot()).account.current?.uiLanguage === 'en'
    await callAssistantInContext(peer, context, 'requireCommentAttachmentTask', taskId, true)
    if (!Number.isInteger(remaining) || remaining < 1 || remaining > maxTaskCommentAttachments) {
      throw new Error(english ? 'This comment cannot take any more attachments.' : '此评论无法添加更多附件。')
    }
    return chooseAttachmentFiles({
      context, title: english ? 'Add comment attachments' : '添加评论附件', remaining, maximumBytes: maxTaskCommentAttachmentBytes,
      limitError: english ? `This comment can take ${remaining} more ${remaining === 1 ? 'attachment' : 'attachments'}.` : `此评论还可添加 ${remaining} 个附件。`,
      readError: english ? 'Could not read this file.' : undefined,
      upload: (name, bytes) => callAssistantInContext(peer, context, 'stageTaskCommentAttachment', taskId, name, bytes),
    })
  })
  handle(channels.downloadTaskCommentAttachment, async (taskId: string, commentId: string, attachmentId: string) => {
    const context = await service.context()
    const attachment = await callAssistantInContext(peer, context, 'taskCommentAttachment', taskId, commentId, attachmentId)
    const english = (await service.snapshot()).account.current?.uiLanguage === 'en'
    return saveAttachment(context, english ? 'Save comment attachment' : '保存评论附件', attachment.name,
      () => callAssistantInContext(peer, context, 'downloadTaskCommentAttachment', taskId, commentId, attachmentId))
  })
  handle(channels.chooseTaskAttachments, async (target: TaskAttachmentTarget, requestedRemaining: number) => {
    const context = await service.context()
    const available = await callAssistantInContext(peer, context, 'requireTaskAttachmentUpload', target)
    if (!Number.isInteger(requestedRemaining) || requestedRemaining < 1 || requestedRemaining > maxTaskAttachments || available < 1) {
      throw new Error('此任务无法添加更多附件。')
    }
    const remaining = Math.min(available, requestedRemaining)
    const result = await chooseAttachmentFiles({
      context, title: '添加任务附件', remaining, maximumBytes: maxTaskAttachmentBytes, limitError: `此任务还可添加 ${remaining} 个附件。`,
      upload: (name, bytes) => callAssistantInContext(peer, context, 'uploadTaskAttachment', target, name, bytes),
    })
    if (target.kind === 'task' && result.attachments.length) {
      try { await service.refreshWorkspace() }
      catch { result.errors.push('附件已添加，任务详情暂时无法刷新。') }
      await service.requireContext(context)
    }
    return result
  })
  handle(channels.downloadTaskAttachment, async (taskId: string, attachmentId: string) => {
    const context = await service.context()
    const attachment = await callAssistantInContext(peer, context, 'taskAttachment', taskId, attachmentId)
    return saveAttachment(context, '保存任务附件', attachment.name, () => callAssistantInContext(peer, context, 'downloadTaskAttachment', taskId, attachmentId))
  })
  handle(channels.downloadCrewArtifact, async (conversationId: string, fileId: string) => {
    const context = await service.context()
    const file = await callAssistantInContext(peer, context, 'crewArtifact', conversationId, fileId)
    return saveAttachment(context, '保存小队文件', file.name, () => callAssistantInContext(peer, context, 'downloadCrewArtifact', conversationId, fileId))
  })
  const textExtensions = ['md', 'markdown', 'txt', 'csv', 'json', 'log']
  const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'gif']
  async function readTextAttachments(paths: string[], context: string) {
    if (paths.length > 12) throw new Error('一次最多添加 12 个文本文件。')
    const files = []
    for (const path of paths) {
      await service.requireContext(context)
      const name = basename(path)
      if (!textExtensions.includes(extname(name).slice(1).toLowerCase())) throw new Error('请选择支持的文本文件。')
      const file = await open(path, 'r')
      try {
        const info = await file.stat()
        if (!info.isFile() || info.size > 120_000) throw new Error(`无法添加过大或无效的文件：${name}`)
        const buffer = Buffer.alloc(info.size + 1)
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
        if (bytesRead > info.size) throw new Error(`文件正在变化，请重新选择：${name}`)
        let content: string
        try { content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead)) }
        catch { throw new Error(`请使用 UTF-8 文本文件：${name}`) }
        if (content.includes('\0')) throw new Error(`文件包含二进制内容：${name}`)
        files.push({ name, content })
      } finally { await file.close() }
      await service.requireContext(context)
    }
    await service.requireContext(context)
    return files
  }
  handle(channels.chooseTextAttachments, async () => {
    const context = await service.context()
    await service.requireContext(context)
    const result = await surface('openDialog', {
      title: '添加本地文本文件', properties: ['openFile', 'multiSelections'], filters: [{ name: '文本文件', extensions: textExtensions }],
    })
    await service.requireContext(context)
    return result.canceled ? null : readTextAttachments(result.filePaths, context)
  })
  handle(channels.chooseChatFiles, async (draftLength: unknown) => {
    if (!Number.isInteger(draftLength) || (draftLength as number) < 0 || (draftLength as number) > 30000) throw new Error('消息长度无效。')
    const context = await service.context()
    await service.requireContext(context)
    const result = await surface('openDialog', {
      title: '添加本地文件', properties: ['openFile', 'multiSelections'], filters: [{ name: '图片和文本文件', extensions: [...imageExtensions, ...textExtensions] }],
    })
    await service.requireContext(context)
    if (result.canceled) return null
    const images: string[] = [], texts: string[] = []
    for (const path of result.filePaths) {
      const extension = extname(path).slice(1).toLowerCase()
      if (imageExtensions.includes(extension)) images.push(path)
      else if (textExtensions.includes(extension)) texts.push(path)
      else throw new Error('请选择支持的图片或文本文件。')
    }
    if (images.length > 4) throw new Error('一次最多添加 4 张图片。')
    const text = await readTextAttachments(texts, context)
    await service.requireContext(context)
    const referenceLength = text.map(formatLocalTextAttachment).join('\n\n').length
    if ((draftLength as number) + referenceLength + (draftLength && text.length ? 2 : 0) > 30000) throw new Error('消息与文档合计超过 30,000 字符，请先缩短正文。')
    const selectedImages = images.length ? await callAssistantInContext(peer, context, 'pickImages', images) : []
    await service.requireContext(context)
    return { images: selectedImages, text }
  })
  handle(channels.openConversationWorkspace, async (id: string) => {
    const error = await surface('openPath', await service.conversationWorkspacePath(id))
    if (error) throw new Error(error)
  })
  handle(channels.repositoryCollaboration, (id: string) => service.repositoryCollaboration(id))
  handle(channels.repositorySendMessage, (id: string, input: unknown) => service.repositorySendMessage(id, input))
  handle(channels.repositoryAutoDeliver, (id: string, enabled: boolean) => service.repositoryAutoDeliver(id, enabled))
  handle(channels.repositoryVerify, (id: string, input: unknown) => service.repositoryVerify(id, input))
  handle(channels.repositoryOpenPath, async (id: string, peer: string, path: string) => surface('showItemInFolder', await service.repositoryOpenPath(id, peer, path)))
  handle(channels.onboardingRanking, () => service.onboardingRanking())
  handle(channels.conversationWorkspaceStorage, (id: string) => service.conversationWorkspaceStorage(id))
  handle(channels.chooseConversationWorkspaceMigration, async (id: string) => {
    const context = await service.context()
    await callAssistantInContext(peer, context, 'conversationWorkspacePath', id)
    const result = await surface('openDialog', {
      title: '选择会话工作目录的迁移位置', properties: ['openDirectory', 'createDirectory'],
    })
    await service.requireContext(context)
    if (result.canceled || !result.filePaths[0]) return null
    return callAssistantInContext(peer, context, 'previewConversationWorkspaceMigration', id, result.filePaths[0],
      [profileDirectory, (await peer.call<StorageLocation>('storage.location')).path, machineDataDirectory()])
  })
  handle(channels.migrateConversationWorkspace, (id: string, token: string) => service.migrateConversationWorkspace(id, token))
  handle(channels.chooseAgentSkills, async () => {
    const context = await service.context()
    await service.requireContext(context)
    const result = await surface('openDialog', {
      title: '选择技能 SKILL.md', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    await service.requireContext(context)
    return result.canceled ? null : callAssistantInContext(peer, context, 'pickAgentSkills', result.filePaths)
  })
  handle(channels.previewSkillUrlImport, (spaceId: string, url: string) => service.previewSkillUrlImport(spaceId, url))
  handle(channels.chooseSpaceSkillFolder, (spaceId: string) => service.chooseSpaceSkillFolder(spaceId))
  handle(channels.parseSkillArchive, (data: Uint8Array) => peer.call('skill.parseArchive', data))
  handle(channels.listSpaceSkills, (spaceId: string) => service.listSpaceSkills(spaceId))
  handle(channels.getMarketSkillState, (spaceId: string | null, reference: MarketSkillReference) => service.getMarketSkillState(spaceId, reference))
  handle(channels.listSkillHub, (query: SkillHubQuery) => service.listSkillHub(query))
  handle(channels.listGrokMarket, () => service.listGrokMarket())
  handle(channels.previewGrokTemplate, (slug: string) => service.previewGrokTemplate(slug))
  handle(channels.updateGrokTemplate, (agentId: string, templateId: string, currentVersion: string) => service.updateGrokTemplate(agentId, templateId, currentVersion))
  handle(channels.setGrokTemplateUpdateMode, (agentId: string, mode: GrokUpdateMode) => service.setGrokTemplateUpdateMode(agentId, mode))
  handle(channels.skillHubCategories, () => service.skillHubCategories())
  handle(channels.previewSkillHub, (slug: string, version: string, publisherHandle?: string) => service.previewSkillHub(slug, version, publisherHandle))
  handle(channels.readSpaceSkill, (spaceId: string, id: string) => service.readSpaceSkill(spaceId, id))
  handle(channels.saveSpaceSkill, (spaceId: string, input: SpaceSkillInput) => service.saveSpaceSkill(spaceId, input))
  handle(channels.saveSpaceSkillBatchItem, (spaceId: string, accountId: string, organizationId: string, requestId: string, input: SpaceSkillInput) => service.saveSpaceSkillBatchItem(spaceId, accountId, organizationId, requestId, input))
  handle(channels.installSpaceSkill, (spaceId: string, reference: MarketSkillReference) => service.installSpaceSkill(spaceId, reference))
  handle(channels.attachMarketSkill, (agent: string, reference: MarketSkillReference) => service.attachMarketSkill(agent, reference))
  handle(channels.connectorSetup, (id: string) => service.connectorSetup(id))
  handle(channels.checkConnector, (id: string) => service.verifyConnector(id))
  handle(channels.setAgentConnector, (agent: string, id: string, enabled: boolean) => service.setAgentConnector(agent, id, enabled))
  handle(channels.openLink, (url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('链接类型不受支持。')
    return surface('openExternal', parsed.href)
  })
  return handlers
}
