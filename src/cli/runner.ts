import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { openCodexAcp } from '../shared/codex-acp.js'
import type { CodexInteractions } from '../shared/codex-acp.js'
import { asObject as record, codexModelEntries, CodexExitUnconfirmedError, findCodex, queryCodex } from '../shared/codex-app-server.js'
import { machineDataDirectory } from '../core/machine-proxy-storage.js'
import type { MachineRunJob } from '../shared/machines.js'
import { stageSharedSkill } from '../shared/skill-runtime-files.js'
import type { SharedRunSkill } from '../shared/space-skills.js'
import type { SkillSupportFile } from '../shared/ecosystem.js'
import { catalogCopilot, detectCopilot, openCopilot } from '../runtime/copilot.js'
import { catalogPi, detectPi, openPi } from '../runtime/pi.js'
import type { RuntimeCatalogModel, RuntimeId, ConversationAttachment } from '../shared/assistant.js'
import type { PairedRuntimeCatalogs } from '../shared/conversation-execution.js'
import { stageCrewWorkspace } from './crew-workspace.js'
import type { ReadCrewFile } from './crew-workspace.js'
import { openCrewWorkspaceMcp } from './crew-workspace-mcp.js'
import { prepareManagedCrew } from './crew-managed-tools.js'
import { stageConversationRunFiles } from '../runtime/conversation-run-files.js'
import { conversationGitInstructions } from '../runtime/conversation-git-context.js'
import { conversationAttachmentTool } from '../runtime/crew-file-tool.js'
import type { ManagedCrewToolRequest } from './crew-managed-tools.js'
import { boundedRunReply, pairedRunProgress } from './paired-run-progress.js'
import type { PairedRunProgress } from '../shared/paired-run-progress.js'
import type { MachineTaskCliRequest } from '../shared/cli-tasks.js'
import { openPairedTaskCli } from './paired-task-cli.js'

// Retain OS and executable lookup variables. Codex also needs the login
// directory selected by the operator of this machine. Jobs supply no environment overrides.
function cleanEnv(useCodexProfile = false): Record<string, string> {
  const allowed = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA'])
  const entries = Object.entries(process.env).filter((entry): entry is [string, string] =>
    entry[1] !== undefined && (allowed.has(entry[0].toUpperCase()) ||
      (useCodexProfile && entry[0].toUpperCase() === 'CODEX_HOME' && isAbsolute(entry[1]))))
  return Object.fromEntries(entries)
}
export async function machineRuntimeCapabilities(signal: AbortSignal): Promise<RuntimeId[]> {
  const probes = [
    findCodex(cleanEnv(true), undefined, signal).then(Boolean),
    detectCopilot(tmpdir()).then(result => result.status.state === 'ready'),
    detectPi(tmpdir()).then(result => result.status.state === 'ready'),
  ]
  const results = await Promise.allSettled(probes)
  signal.throwIfAborted()
  return (['codex', 'copilot', 'pi'] as const).filter((_, index) => {
    const probe = results[index]
    return probe.status === 'fulfilled' && probe.value
  })
}

async function machineModels(runtime: RuntimeId, signal: AbortSignal): Promise<RuntimeCatalogModel[]> {
  const cwd = tmpdir()
  if (runtime === 'pi') {
    const { installation } = await detectPi(cwd)
    return installation ? (await catalogPi(installation, cwd)).models : []
  }
  if (runtime === 'copilot') {
    const { installation } = await detectCopilot(cwd)
    return installation ? (await catalogCopilot(installation, cwd, { parameters: [], environment: {} })).models : []
  }
  const env = cleanEnv(true)
  const installation = await findCodex(env, undefined, signal)
  if (!installation) return []
  return queryCodex(installation.command, cwd, env, [], AbortSignal.any([signal, AbortSignal.timeout(12_000)]), async request => {
    const models: RuntimeCatalogModel[] = []
    const cursors = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await request('model/list', cursor ? { cursor } : {})
      if (!Array.isArray(page.data)) break
      models.push(...codexModelEntries(page.data))
      cursor = typeof page.nextCursor === 'string' ? page.nextCursor : undefined
      if (!cursor || cursors.has(cursor)) break
      cursors.add(cursor)
    } while (models.length < 100 && cursors.size < 15)
    return models
  })
}

export async function machineConversationCatalogs(runtimes: RuntimeId[], signal: AbortSignal): Promise<PairedRuntimeCatalogs> {
  return Object.fromEntries(await Promise.all(runtimes.map(async runtime => {
    const models = await machineModels(runtime, signal).catch(() => [])
    const unique = new Map<string, RuntimeCatalogModel>()
    for (const model of models) {
      if (!model.id.trim() || model.id.length > 256 || /[\x00-\x1f\x7f]/.test(model.id) || unique.has(model.id)) continue
      const label = model.label.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160) || model.id.slice(0, 160)
      const { default: isDefault, ...entry } = model
      unique.set(model.id, { ...entry, label, ...(isDefault ? { default: true } : {}) })
      if (unique.size === 100) break
    }
    return [runtime, [...unique.values()]]
  })))
}

const accessPolicies = {
  'read-only': { sandbox: 'read-only', nativeSandbox: 'readOnly', approvalPolicy: 'never', approvalsReviewer: 'user' },
  'workspace-write': { sandbox: 'workspace-write', nativeSandbox: 'workspaceWrite', approvalPolicy: 'never', approvalsReviewer: 'user' },
  'request-approval': { sandbox: 'workspace-write', nativeSandbox: 'workspaceWrite', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'auto-review': { sandbox: 'workspace-write', nativeSandbox: 'workspaceWrite', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  'full-access': { sandbox: 'danger-full-access', nativeSandbox: 'dangerFullAccess', approvalPolicy: 'never', approvalsReviewer: 'user' },
} as const

export class MachineConversationError extends Error {}

async function runDirectory(directory: string | undefined, temporary: string): Promise<string> {
  if (directory === undefined) return temporary
  if (!isAbsolute(directory)) throw new MachineConversationError('请选择执行机器上的绝对路径。')
  const path = await realpath(directory).catch(() => undefined)
  if (!path || !(await stat(path).catch(() => undefined))?.isDirectory()) throw new MachineConversationError('所选工作目录在执行机器上不存在或不可访问。')
  return path
}

export async function executeRun(job: MachineRunJob, signal: AbortSignal,
  loadPackage?: (reference: { id: string; revision: number }) => Promise<Record<string, unknown>>, readFile?: ReadCrewFile, crewRequest?: ManagedCrewToolRequest,
  readConversationFile?: (file: ConversationAttachment) => Promise<Uint8Array>,
  onApproval?: CodexInteractions['onApproval'], onProgress?: (progress: PairedRunProgress) => void,
  taskRequest?: (input: MachineTaskCliRequest) => Promise<unknown>): Promise<string> {
  const root = join(machineDataDirectory(), 'runner-workspaces')
  await mkdir(root, { recursive: true })
  const temporary = await mkdtemp(join(root, 'run-'))
  let session: { dispose(): Promise<void> } | undefined
  let unsubscribeProgress: (() => void) | undefined
  const progress = onProgress && pairedRunProgress(onProgress)
  let crewMcp: Awaited<ReturnType<typeof openCrewWorkspaceMcp>> | undefined
  let taskCli: Awaited<ReturnType<typeof openPairedTaskCli>> | undefined
  let disposed = true
  const markDisposable = () => writeFile(join(temporary, '.crewmesh-disposable.json'), JSON.stringify({ schema: 1, terminal: true, finishedAt: Date.now() }), { flag: 'wx', mode: 0o600 })
  try {
    const cwd = await runDirectory(job.conversationOptions?.directory, temporary)
    const access = job.conversationOptions?.access ?? 'read-only'
    const workspace = await stageCrewWorkspace(temporary, job.prompt, job.crewFiles ?? [], signal, readFile)
    const conversationFiles = await stageConversationRunFiles(temporary, job.conversationFiles ?? [], async file => {
      if (!readConversationFile) throw new Error('此 runner 未连接会话附件服务。')
      return readConversationFile(file)
    }, signal)
    const gitContext = await conversationGitInstructions(job.conversationGit, signal)
    const prompt = [workspace.prompt, conversationFiles.prompt, gitContext.prompt].filter(Boolean).join('\n\n')
    if (job.taskCli && taskRequest) taskCli = await openPairedTaskCli(job.taskCli, taskRequest, signal)
    const instructions = [taskCli?.instructions, job.instructions]
    if (job.managedCrew && !crewRequest) throw new Error('当前 worker 没有连接到托管小队工具。')
    const managed = job.managedCrew && crewRequest ? await prepareManagedCrew(job.managedCrew, crewRequest) : undefined
    if (managed) instructions.push(...managed.instructions)
    const tools = [...managed?.tools ?? [],
      ...(taskCli ? [taskCli.tool] : []),
      ...(conversationFiles.readText ? [{ ...conversationAttachmentTool, invoke: conversationFiles.readText }] : []),
      ...(gitContext.tool ? [gitContext.tool] : []),
    ]
    if (job.runtimeId !== 'pi' && (workspace.readText || tools.length)) crewMcp = await openCrewWorkspaceMcp(workspace.readText, signal, tools)
    for (const reference of job.sharedSkillPackages ?? []) {
      signal.throwIfAborted()
      const result = await loadPackage?.(reference)
      const skill = record(result?.skill)
      if (!skill || skill.id !== reference.id || skill.revision !== reference.revision || typeof skill.name !== 'string' ||
          typeof skill.description !== 'string' || typeof skill.body !== 'string' || !Array.isArray(result?.supportFiles)) {
        throw new Error('Unable to load the shared skill package.')
      }
      signal.throwIfAborted()
      instructions.push(await stageSharedSkill(temporary, skill as unknown as SharedRunSkill, result.supportFiles as SkillSupportFile[]))
    }
    const appendedInstructions = instructions.filter(Boolean).join('\n\n')
    if (job.runtimeId === 'copilot' || job.runtimeId === 'pi') {
      const options = { cwd, signal, name: job.agentName, model: job.modelId, instructions: appendedInstructions }
      const runtime = job.runtimeId === 'pi' ? await detectPi(cwd) : await detectCopilot(cwd)
      signal.throwIfAborted()
      if (runtime.status.state !== 'ready' || !runtime.installation) throw new Error(runtime.status.detail ?? '目标机器上的 Runtime 不可用。')
      const native = job.runtimeId === 'pi'
        ? await openPi(runtime.installation, { ...options, readCrewText: workspace.readText, crewTools: tools, finalMessageOnly: job.crew === true })
        : await openCopilot(runtime.installation, {
          ...options, access, onApproval, launch: { parameters: [], environment: {} }, environment: { ...cleanEnv(), ...taskCli?.env }, crewMcp: crewMcp?.mcp, crewMcpTools: crewMcp?.toolNames,
        })
      session = native
      if (progress) unsubscribeProgress = native.events(progress.native)
      const reply = await native.send(prompt, job.runtimeId === 'pi' ? [] : conversationFiles.images, 15 * 60_000)
      if (reply === undefined || signal.aborted) throw new Error('机器运行未完成。')
      return boundedRunReply(reply)
    }
    const clean = { ...cleanEnv(true), ...taskCli?.env }
    const installation = await findCodex(clean, undefined, signal)
    if (!installation) throw new Error('Codex CLI is unavailable.')
    const { sandbox, nativeSandbox, approvalPolicy, approvalsReviewer } = accessPolicies[access]
    const codex = await openCodexAcp({ cwd, signal, env: clean, command: installation.command, model: job.modelId, onApproval,
      effort: job.conversationOptions?.reasoningEffort, serviceTier: job.conversationOptions?.serviceTier,
      appendSystemPrompt: appendedInstructions,
      ...(crewMcp ? { mcpServers: [crewMcp.mcp] } : {}),
      args: ['-c', `sandbox_mode="${sandbox}"`, '-c', 'project_doc_max_bytes=0'],
      async open(request) {
        const result = await request('config/read', { cwd, includeLayers: false })
        const config = record(result.config)
        if (!config || (config.mcp_servers !== undefined && !record(config.mcp_servers))) throw new Error('Unable to verify Codex MCP configuration.')
        const disabled = Object.fromEntries(Object.keys(record(config.mcp_servers) ?? {}).map(name => [name, { enabled: false }]))
        signal.throwIfAborted()
        return { sandbox, approvalPolicy, ...(approvalPolicy !== 'never' ? { approvalsReviewer } : {}), config: { mcp_servers: disabled } }
      },
    })
    session = codex
    const reviewerMatches = approvalPolicy === 'never' || codex.effective.reviewer === approvalsReviewer ||
      (approvalsReviewer === 'auto_review' && codex.effective.reviewer === 'guardian_subagent')
    if (codex.effective.sandbox !== nativeSandbox || codex.effective.approval !== approvalPolicy || !reviewerMatches) {
      throw new MachineConversationError('目标机器的 Codex 未确认本轮所选权限。')
    }
    if (job.conversationOptions?.modelId && codex.effective.model !== job.conversationOptions.modelId) {
      throw new MachineConversationError('目标机器的 Codex 未确认本轮所选模型。')
    }
    signal.throwIfAborted()
    if (progress) unsubscribeProgress = codex.events(progress.codex)
    const reply = await codex.prompt(prompt, { signal, images: conversationFiles.images })
    if (signal.aborted || reply.kind !== 'completed') throw new Error('Codex run did not complete.')
    return boundedRunReply(job.crew ? reply.finalText : reply.text)
  } catch (error) {
    if (error instanceof CodexExitUnconfirmedError) disposed = false
    throw error
  } finally {
    unsubscribeProgress?.()
    taskCli?.close()
    crewMcp?.close()
    if (session) { try { await session.dispose() } catch { disposed = false } }
    // Only a known terminal, disposed session may leave a cleanup receipt.
    if (signal.aborted && session && disposed) await markDisposable().catch(() => undefined)
    else if (disposed) await rm(temporary, { recursive: true, force: true }).catch(() => undefined)
  }
}
