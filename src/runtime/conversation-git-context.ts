import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { conversationGitOrigin, conversationGitPath } from '../shared/conversation-execution.js'
import type { ConversationGitContext } from '../shared/conversation-execution.js'
import type { RuntimeCrewTool } from './crew-file-tool.js'
import { conversationGitTool } from './crew-file-tool.js'

const run = promisify(execFile)
const revisionPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  const { stdout } = await run('git', ['--no-optional-locks', '-C', cwd, ...args], {
    signal, timeout: 3000, windowsHide: true, maxBuffer: 256 * 1024,
  })
  return stdout
}

export async function describeConversationGit(cwd: string): Promise<ConversationGitContext> {
  const origin = conversationGitOrigin(await git(cwd, ['config', '--get', 'remote.origin.url']).then(value => value.trim()).catch(() => ''))
  const [head, branch, status, upstream] = await Promise.all([
    git(cwd, ['rev-parse', '--verify', 'HEAD']).then(value => value.trim()).catch(() => ''),
    git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']).then(value => value.trim()).catch(() => ''),
    git(cwd, ['status', '--porcelain=v1', '--untracked-files=all', '--no-renames', '-z']).catch(() => ''),
    git(cwd, ['rev-parse', '--verify', '@{upstream}']).then(value => value.trim()).catch(() => ''),
  ])
  const paths = status.split('\0').map(line => line.slice(3)).filter(conversationGitPath).slice(0, 20)
  return { ...(origin ? { origin, ...(revisionPattern.test(head) ? { revision: head } : {}),
    ...(/^[\w./-]{1,200}$/.test(branch) ? { branch } : {}) } : {}),
    ...(paths.length ? { paths } : {}), localOnly: !origin || !upstream || head !== upstream || !!status }
}

export async function conversationGitInstructions(context: ConversationGitContext | undefined, signal: AbortSignal,
  repositoryConfig = process.env.CREWMESH_RUNNER_REPOSITORIES): Promise<{ prompt: string; tool?: RuntimeCrewTool }> {
  if (!context) return { prompt: '' }
  const origin = conversationGitOrigin(context.origin)
  const revision = typeof context.revision === 'string' && revisionPattern.test(context.revision) ? context.revision : undefined
  const paths = Array.isArray(context.paths) ? context.paths.filter(conversationGitPath).slice(0, 20) : []
  let repository: unknown
  try {
    const configured = JSON.parse(repositoryConfig ?? '{}') as Record<string, unknown>
    if (origin && configured && Object.hasOwn(configured, origin)) repository = configured[origin]
  } catch { /* A missing or invalid local mapping cannot authorize a repository. */ }
  const lines = [origin ? 'Git 交接信息：' + JSON.stringify({ origin, revision, branch: context.branch, paths }) : '来源机器的工作区没有可验证的 Git 远端。']
  let available = false
  let tool: RuntimeCrewTool | undefined
  if (origin && revision && typeof repository === 'string' && isAbsolute(repository)) {
    try {
      const actualOrigin = conversationGitOrigin((await git(repository, ['config', '--get', 'remote.origin.url'], signal)).trim())
      if (actualOrigin === origin && (await git(repository, ['rev-parse', '--verify', revision + '^{commit}'], signal)).trim() === revision) {
        available = true
        const root = repository
        tool = { ...conversationGitTool, async invoke(args) {
          const input = args as { path?: unknown; offset?: unknown } | undefined
          const offset = input?.offset ?? 0
          if (!conversationGitPath(input?.path) || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Git 文件读取参数无效。')
          const content = await git(root, ['cat-file', 'blob', revision + ':' + input.path], signal)
          if (content.includes('\0') || offset > content.length) throw new Error('文件无法作为 UTF-8 文本读取。')
          const text = content.slice(offset, offset + 8_000).replace(/[\uD800-\uDBFF]$/, '')
          return { path: input.path, text, ...(offset + text.length < content.length ? { nextOffset: offset + text.length } : {}) }
        } }
        lines.push('目标机器已配准此仓库并验证了提交：' + JSON.stringify({ repository, revision }) + '。可用 read_conversation_git_file 按相对路径读取提交中的文件。')
        const found = await Promise.all(paths.map(path => git(repository as string, ['cat-file', '-e', revision + ':' + path], signal).then(() => true, () => false)))
        const missing = paths.filter((_, index) => !found[index])
        if (missing.length) lines.push('该提交中缺少：' + JSON.stringify(missing) + '。请向用户请求这些文件的原件、补丁或可同步的提交。')
      }
    } catch { signal.throwIfAborted() }
  }
  if (!available && origin) lines.push('目标机器缺少可核对的仓库或提交。请具体说明缺少的文件或提交，并根据已有对话继续。')
  if (context.localOnly || !origin) lines.push('来源机器未提交或未同步的改动仍保留在原机器。若缺文件，请向用户请求附件、补丁或已推送的提交。')
  return { prompt: lines.join('\n'), tool }
}
