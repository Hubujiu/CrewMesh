import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CrewGitRevision } from '../shared/crew-integrations.js'

const commitPattern = /^(?:[a-f\d]{40}|[a-f\d]{64})$/
const gitPath = /^[^\x00-\x1f\x7f<>:"|?*\\]+$/
const environmentKeys = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'LD_LIBRARY_PATH'])
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export interface CrewGitChange { path: string; content: string | null }
export interface CrewGitEdit { changes: CrewGitChange[]; message: string; expectedCommit: string; resolveConflicts?: true }

export function validCrewGitBranch(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9/_-]*(?:\.[A-Za-z0-9/_-]+)*$/.test(value) && value.length <= 128 &&
    !value.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock')) && !value.startsWith('crewmesh/')
}

export function crewGitPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 512 || !gitPath.test(value) || value.split('/').some(part =>
    !part || part === '.' || part === '..' || part.toLowerCase() === '.git' || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('请输入仓库中的有效相对路径。')
  }
  return value
}

export function readCrewGitEdit(value: unknown): CrewGitEdit {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('仓库提交参数无效。')
  const data = value as Record<string, unknown>
  if (typeof data.expectedCommit !== 'string' || !commitPattern.test(data.expectedCommit) || typeof data.message !== 'string' ||
    !data.message.trim() || data.message.length > 280 || /[\x00-\x1f\x7f]/.test(data.message) || !Array.isArray(data.changes) || !data.changes.length || data.changes.length > 12 ||
    data.resolveConflicts !== undefined && typeof data.resolveConflicts !== 'boolean') {
    throw new Error('仓库提交需要基准提交号、提交说明和文件变更。')
  }
  const changes: CrewGitChange[] = data.changes.map(change => {
    const path = crewGitPath(change?.path), content = change?.content
    if (content !== null && (typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content) > 64_000)) throw new Error('文件变更必须是 64 KB 以内的 UTF-8 文本。')
    return { path, content }
  })
  if (new Set(changes.map(item => item.path.toLowerCase())).size !== changes.length || Buffer.byteLength(JSON.stringify(changes)) > 96_000) throw new Error('仓库变更重复或超过大小限制。')
  return { changes, expectedCommit: data.expectedCommit, message: data.message.trim(), ...(data.resolveConflicts === true ? { resolveConflicts: true } : {}) }
}

function verifyRevision(revision: CrewGitRevision) {
  if (!commitPattern.test(revision.commit) || !revision.ref.startsWith('refs/heads/') || !/^[A-Za-z0-9_./-]{12,180}$/.test(revision.ref) ||
    revision.ref.includes('..') || revision.ref.endsWith('/')) throw new Error('Git 提交引用无效。')
}

function git(cwd: string, args: string[], signal: AbortSignal, authorization?: string, input?: string, timestamp?: number) {
  const config = [['core.hooksPath', join(cwd, 'disabled-git-hooks')], ['http.followRedirects', 'false'], ['credential.helper', ''], ['fetch.fsckObjects', 'true'], ['core.autocrlf', 'false']]
  if (authorization) config.push(['http.extraHeader', 'Authorization: ' + authorization])
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => environmentKeys.has(name.toUpperCase()))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'http:https', GIT_LITERAL_PATHSPECS: '1',
    GIT_CONFIG_COUNT: String(config.length),
    ...Object.fromEntries(config.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])),
    GIT_AUTHOR_NAME: 'CrewMesh', GIT_AUTHOR_EMAIL: 'crewmesh@localhost', GIT_COMMITTER_NAME: 'CrewMesh', GIT_COMMITTER_EMAIL: 'crewmesh@localhost',
    ...(timestamp === undefined ? {} : { GIT_AUTHOR_DATE: `@${timestamp} +0000`, GIT_COMMITTER_DATE: `@${timestamp} +0000` }),
  }
  return new Promise<{ code: number; text: string; bytes: Buffer }>((resolve, reject) => {
    const child = execFile('git', args, { cwd, env, encoding: 'buffer', maxBuffer: 2 * 1024 * 1024, windowsHide: true, signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]) }, (error, output) => {
      if (!error || typeof error.code === 'number' && !error.killed) resolve({ code: error?.code as number ?? 0, text: output.toString('utf8'), bytes: output })
      else reject(new Error('Git 调用未完成。请检查 Git 安装、远端连通性和仓库大小。'))
    })
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(input)
  })
}

export function crewGitWorkRef(executionId: string, nodeId: string) {
  const uuid = /^[a-f\d-]{36}$/
  if (!uuid.test(executionId) || !uuid.test(nodeId)) throw new Error('小队 Git 分支标识无效。')
  return `refs/heads/crewmesh/${executionId}/${nodeId}`
}

export interface ManagedGitTarget {
  remote: string
  authorization?: string
  signal: AbortSignal
  authorizeWrite(): void
}

async function withGit<T>(target: ManagedGitTarget, revisions: readonly CrewGitRevision[], action: (run: (args: string[], input?: string, timestamp?: number) => Promise<string>, inspect: (args: string[]) => ReturnType<typeof git>) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-managed-git-'))
  const inspect = (args: string[], input?: string, timestamp?: number) => git(directory, args, target.signal, target.authorization, input, timestamp)
  const run = async (args: string[], input?: string, timestamp?: number) => {
    const result = await inspect(args, input, timestamp)
    if (result.code !== 0) throw new Error('Git 操作失败。请检查远端地址、权限或分支是否被外部更新。')
    return result.text
  }
  try {
    await run(['init', '--bare', '--template=', `--object-format=${revisions[0]?.commit.length === 64 ? 'sha256' : 'sha1'}`, '.'])
    if (revisions.length) {
      for (const revision of revisions) verifyRevision(revision)
      const refs = [...new Set(revisions.map(item => item.ref))]
      await run(['fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', target.remote, ...refs.map((ref, index) => `+${ref}:refs/crewmesh-input/${index}`)])
      for (const revision of revisions) {
        const fetched = (await run(['rev-parse', `refs/crewmesh-input/${refs.indexOf(revision.ref)}`])).trim()
        if (fetched !== revision.commit) {
          const exists = await inspect(['cat-file', '-t', revision.commit])
          // A moving branch can still contain our pinned input as an ancestor.
          if (exists.code !== 0 || exists.text.trim() !== 'commit' || (await inspect(['merge-base', '--is-ancestor', revision.commit, fetched])).code !== 0) {
            throw new Error('远端分支已改写，无法读取小队锁定的提交。')
          }
        }
      }
    }
    return await action(run, inspect)
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }) }
}

export async function resolveCrewGit(target: ManagedGitTarget, ref: string): Promise<CrewGitRevision> {
  return withGit(target, [], async run => {
    const rows = (await run(['ls-remote', '--refs', '--exit-code', '--', target.remote, ref])).trim().split(/\r?\n/)
    const [commit, actual] = rows[0].split('\t')
    const revision = { commit, ref }
    if (rows.length !== 1 || actual !== ref) throw new Error('远端未返回唯一的 Git 分支。')
    verifyRevision(revision)
    return revision
  })
}

function treeEntry(line: string) {
  const [header, path] = line.split('\t', 2)
  const [mode, type, object] = header.split(' ')
  return { path, mode, type, object }
}

export function listCrewGit(target: ManagedGitTarget, revision: CrewGitRevision, prefix?: string) {
  return withGit(target, [revision], async run => {
    const paths = (await run(['ls-tree', '-r', '-z', '--name-only', revision.commit, ...(prefix ? ['--', prefix] : [])])).split('\0').filter(Boolean)
    const listed: string[] = []
    let bytes = 0
    for (const path of paths.slice(0, 240)) {
      bytes += Buffer.byteLength(JSON.stringify(path)) + 1
      if (bytes > 80_000) break
      listed.push(path)
    }
    return { revision, paths: listed, truncated: listed.length < paths.length }
  })
}

export function readCrewGit(target: ManagedGitTarget, revision: CrewGitRevision, path: string, offset: number) {
  return withGit(target, [revision], async (run, inspect) => {
    const entries = (await run(['ls-tree', '-z', revision.commit, '--', path])).split('\0').filter(Boolean)
    const item = entries.length === 1 && treeEntry(entries[0])
    if (!item || item.path !== path || item.type !== 'blob' || !/^100(?:644|755)$/.test(item.mode)) throw new Error('仓库中没有这个普通文件。')
    const size = Number((await run(['cat-file', '-s', item.object])).trim())
    if (!Number.isSafeInteger(size) || size > 256_000) throw new Error('文件超过小队文本读取大小限制。')
    const blob = await inspect(['cat-file', 'blob', item.object])
    if (blob.code !== 0 || blob.bytes.length !== size || blob.bytes.includes(0)) throw new Error('此文件不是可用的 UTF-8 文本。')
    let text: string
    try { text = utf8.decode(blob.bytes) } catch { throw new Error('此文件不是可用的 UTF-8 文本。') }
    if (offset > text.length) throw new Error('读取位置超出文件长度。')
    const value = text.slice(offset, offset + 8_000).replace(/[\uD800-\uDBFF]$/, '')
    return { revision, path, text: value, ...(offset + value.length < text.length ? { nextOffset: offset + value.length } : {}) }
  })
}

async function publish(target: ManagedGitTarget, inspect: (args: string[]) => Promise<{ code: number; text: string }>, base: CrewGitRevision, commit: string, ref: string) {
  const revision = { commit, ref }
  verifyRevision(revision)
  if (!ref.startsWith('refs/heads/crewmesh/')) throw new Error('仓库提交仅可发布到此小队的作业分支。')
  target.signal.throwIfAborted()
  target.authorizeWrite()
  const pushed = await inspect(['push', '--porcelain', `--force-with-lease=${ref}:${base.ref === ref ? base.commit : ''}`, '--', target.remote, `${commit}:${ref}`]).catch(() => undefined)
  if (pushed?.code === 0) return revision
  const remote = await inspect(['ls-remote', '--refs', '--exit-code', '--', target.remote, ref]).catch(() => undefined)
  if (remote?.code === 0 && remote.text.trim() === `${commit}\t${ref}`) return revision
  throw new Error('Git 提交未获远端确认。请检查权限和分支状态。')
}

export function commitCrewGit(target: ManagedGitTarget, base: CrewGitRevision, ref: string, edit: CrewGitEdit, resolvedParents: readonly CrewGitRevision[] = []) {
  if (base.commit !== edit.expectedCommit) throw new Error('小队仓库提交已变化，请重新读取当前提交。')
  return withGit(target, [base, ...resolvedParents], async (run, inspect) => {
    await run(['read-tree', base.commit])
    for (const change of edit.changes) {
      const existing = (await run(['ls-files', '-z', '--stage', '--', change.path])).split('\0').filter(Boolean)
      const item = existing.length === 1 ? treeEntry(existing[0]) : undefined
      if (existing.length > 1 || item && (item.path !== change.path || !/^100(?:644|755)$/.test(item.mode))) throw new Error('只允许变更仓库内的普通文件。')
      if (change.content === null) {
        if (!item) throw new Error('要删除的文件不在仓库中。')
        await run(['update-index', '--force-remove', '--', change.path])
      } else {
        const object = (await run(['hash-object', '-w', '--stdin'], change.content)).trim()
        await run(['update-index', '--add', '--cacheinfo', `${item?.mode ?? '100644'},${object},${change.path}`])
      }
    }
    const tree = (await run(['write-tree'])).trim()
    if (!resolvedParents.length && tree === (await run(['rev-parse', `${base.commit}^{tree}`])).trim()) return base
    const parents = [...new Set([base.commit, ...resolvedParents.map(item => item.commit)])]
    const commit = (await run(['commit-tree', tree, ...parents.flatMap(parent => ['-p', parent]), '-m', edit.message])).trim()
    return publish(target, inspect, base, commit, ref)
  })
}

export function joinCrewGit(target: ManagedGitTarget, base: CrewGitRevision, children: readonly CrewGitRevision[], ref: string) {
  return withGit(target, [base, ...children], async (run, inspect) => {
    let head = base.commit
    for (const child of children) {
      if ((await inspect(['merge-base', '--is-ancestor', child.commit, head])).code === 0) continue
      if ((await inspect(['merge-base', '--is-ancestor', head, child.commit])).code === 0) { head = child.commit; continue }
      const merged = await inspect(['merge-tree', '--write-tree', head, child.commit])
      if (merged.code === 1) return { revision: base, conflicts: children }
      const tree = merged.text.split(/\r?\n/)[0].trim()
      if (merged.code !== 0 || !commitPattern.test(tree)) throw new Error('Git 分支汇合失败。')
      const dates = (await run(['show', '--no-patch', '--format=%ct', head, child.commit])).trim().split(/\s+/).map(Number)
      if (dates.length !== 2 || !dates.every(date => Number.isSafeInteger(date) && date >= 0)) throw new Error('Git 提交时间无效。')
      // A lease retry reconstructs the same commit if a previous push lost its receipt.
      head = (await run(['commit-tree', tree, '-p', head, '-p', child.commit, '-m', 'CrewMesh 小队汇合'], undefined, Math.max(...dates) + 1)).trim()
    }
    if (head === base.commit) return { revision: base, conflicts: [] }
    return { revision: await publish(target, inspect, base, head, ref), conflicts: [] }
  })
}
