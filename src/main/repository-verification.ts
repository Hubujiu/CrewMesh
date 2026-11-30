import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { RepositoryCheckGroup, RepositoryCheckInput, RepositoryCheckResult } from '../shared/repository-collaboration'
import { gitEnvironment } from './git-source'
import { identifyRepository, objectId, repositoryGit } from './repository-git'
import type { RepositoryDirectory } from './repository-git'

const run = promisify(execFile)
const author = { GIT_AUTHOR_NAME: 'CrewMesh Verification', GIT_AUTHOR_EMAIL: 'verification@crewmesh.local',
  GIT_COMMITTER_NAME: 'CrewMesh Verification', GIT_COMMITTER_EMAIL: 'verification@crewmesh.local',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' }
const maxOutput = 12_000
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

export interface VerificationSession {
  id: string
  directory: RepositoryDirectory
}

export function validIntegrationTarget(ref: string) {
  return objectId.test(ref) || /^(?!-)[a-zA-Z0-9_./-]{1,200}$/.test(ref) && !ref.includes('..')
}

function alternates(sessions: VerificationSession[]) {
  // Git accepts C-quoted entries, which keeps its path-list delimiter inside a directory name literal.
  const gitPath = (path: string) => process.platform === 'win32' ? path.replaceAll('\\', '/') : path
  return [...new Set(sessions.map(session => JSON.stringify(gitPath(join(session.directory.common, 'objects')))))].join(delimiter)
}

async function indexFingerprint(root: string, signal: AbortSignal) {
  const index = (await repositoryGit(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], undefined, signal)).stdout.trimEnd()
  const content = await readFile(index).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
  return hash(content ?? '')
}

async function capture(session: VerificationSession, scratch: string, objectEnv: NodeJS.ProcessEnv, indexId: number, signal: AbortSignal) {
  const { root } = session.directory
  const env = { ...objectEnv, GIT_INDEX_FILE: join(scratch, `source-${indexId}.index`),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: alternates([session]) }
  const [validated, sparse, head, index] = await Promise.all([
    repositoryGit(root, ['ls-files', '--stage', '-z'], undefined, signal),
    repositoryGit(root, ['config', '--bool', '--get', 'core.sparseCheckout'], undefined, signal, 1),
    repositoryGit(root, ['rev-parse', '--verify', 'HEAD'], undefined, signal),
    indexFingerprint(root, signal),
  ])
  const hasUnsupportedEntries = validated.stdout.split('\0').some(entry => /^160000 |^[0-7]+ [a-f0-9]+ [123]\t/.test(entry))
  if (hasUnsupportedEntries || sparse.stdout.trim() === 'true') {
    throw new Error('Resolve unmerged files and use a full checkout without submodules for verification.')
  }
  const commit = head.stdout.trim()
  await repositoryGit(root, ['read-tree', commit], env, signal)
  await repositoryGit(root, ['add', '--all', '--', '.'], env, signal)
  const privateIndex = await repositoryGit(root, ['ls-files', '--stage', '-z'], env, signal)
  if (privateIndex.stdout.split('\0').some(entry => entry.startsWith('160000 '))) throw new Error('A nested Git checkout cannot be captured.')
  const { stdout } = await repositoryGit(root, ['write-tree'], env, signal)
  return { sessionId: session.id, head: commit, tree: stdout.trim(), index }
}

async function runCheck(
  bare: string,
  scratch: string,
  tree: string,
  indexId: number,
  check: RepositoryCheckInput,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv,
): Promise<Omit<RepositoryCheckGroup, 'sessions' | 'tree'>> {
  const cwd = join(scratch, `check-${indexId}`)
  const output = (value: string) => value
    .replaceAll(pathToFileURL(cwd).href, '<checkout>')
    .replaceAll(cwd, '<checkout>')
    .trim()
    .slice(-maxOutput)
  await mkdir(cwd)
  const gitEnv = { ...env, GIT_INDEX_FILE: join(scratch, `check-${indexId}.index`), GIT_WORK_TREE: cwd }
  try {
    await repositoryGit(bare, ['read-tree', tree], gitEnv, signal)
    await repositoryGit(bare, ['checkout-index', '--all'], gitEnv, signal)
    const result = await run(check.executable, check.args, { cwd, env: gitEnvironment(), signal, timeout: 120_000, maxBuffer: 512_000, windowsHide: true })
    return { state: 'passed', exitCode: 0, output: output(result.stdout + result.stderr) }
  } catch (error) {
    signal.throwIfAborted()
    const result = error as Error & {
      code?: number
      stdout?: string
      stderr?: string
      killed?: boolean
    }
    const exited = typeof result.code === 'number' && !result.killed
    const message = exited
      ? [result.stdout, result.stderr].filter(Boolean).join('\n')
      : result.stderr || result.message
    return {
      state: exited ? 'failed' : 'error',
      exitCode: exited ? result.code : undefined,
      output: output(message),
    }
  }
}

function verificationState(baseline: RepositoryCheckGroup, groups: RepositoryCheckGroup[]): RepositoryCheckResult['state'] {
  if (groups.some(group => group.state === 'conflict')) return 'text-conflict'
  if (baseline.state === 'failed') return 'baseline-failure'
  if (groups.some(group => group.sessions.length === 1 && group.state === 'failed')) return 'individual-failure'
  if (groups.some(group => group.repeated)) return 'combination-failure'
  if (groups.every(group => group.state === 'passed')) return 'passed'
  return 'inconclusive'
}

export async function verifyRepositoryCombination(sessions: VerificationSession[], targetDirectory: string, ref: string, check: RepositoryCheckInput,
  signal: AbortSignal, cache: Map<string, RepositoryCheckResult>) {
  if (sessions.length < 2 || sessions.length > 3 || !validIntegrationTarget(ref)) throw new Error('Select two or three sessions and a valid target.')
  const scratch = await mkdtemp(join(tmpdir(), 'crewmesh-check-'))
  try {
    const bare = join(scratch, 'repo')
    const targetHead = async () => (await repositoryGit(targetDirectory, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], undefined, signal)).stdout.trim()
    const target = await targetHead()
    const targetRepository = await identifyRepository(targetDirectory)
    if (!targetRepository) throw new Error('The verification target repository is unavailable.')
    const format = (await repositoryGit(targetDirectory, ['rev-parse', '--show-object-format'], undefined, signal)).stdout.trim()
    if (format !== 'sha1' && format !== 'sha256') throw new Error('Unsupported Git object format.')
    await repositoryGit(scratch, ['init', '--bare', '--template=', `--object-format=${format}`, bare], undefined, signal)
    const objectEnv = { GIT_OBJECT_DIRECTORY: join(bare, 'objects') }
    const env = { ...objectEnv, GIT_ALTERNATE_OBJECT_DIRECTORIES: alternates([...sessions, { id: '', directory: targetRepository }]) }
    async function snapshot() {
      const captured: RepositoryCheckResult['snapshots'] = []
      // Each worktree has a private index. Windows requires a single writer for their shared object database.
      for (const [index, session] of sessions.entries()) {
        captured.push(await capture(session, scratch, objectEnv, index, signal))
      }
      return captured
    }
    const snapshots = await snapshot()
    async function inputsChanged() {
      const current = await snapshot()
      return JSON.stringify(snapshots) !== JSON.stringify(current) || target !== await targetHead()
    }
    if (await inputsChanged()) {
      throw new Error('A worktree, its index or the target changed while taking snapshots. Run the check again.')
    }
    const key = hash(JSON.stringify([target, snapshots, check, process.platform, process.arch, gitEnvironment()]))
    const cached = cache.get(key)
    if (cached) return cached
    const git = (args: string[], allowedExit = 0) => repositoryGit(bare, args, { ...env, ...author }, signal, allowedExit)
    const commit = async (tree: string, ...parents: string[]) => (await git(['commit-tree', tree, ...parents.flatMap(parent => ['-p', parent]), '-m', 'CrewMesh verification snapshot'])).stdout.trim()
    const inputs: string[] = []
    for (const item of snapshots) {
      inputs.push(await commit(item.tree, item.head))
    }
    const byMask = new Map<number, { commit?: string; outcome: RepositoryCheckGroup }>()
    let checkId = 0
    const checkTree = (tree: string) => runCheck(bare, scratch, tree, ++checkId, check, signal, env)
    const baselineTree = (await git(['rev-parse', `${target}^{tree}`])).stdout.trim()
    const baseline = { sessions: [], tree: baselineTree, ...await checkTree(baselineTree) }
    byMask.set(0, { commit: target, outcome: baseline })
    const full = (1 << sessions.length) - 1
    for (let mask = 1; mask <= full; mask++) {
      const sessionIds = sessions.filter((_, i) => mask & (1 << i)).map(item => item.id)
      const last = Math.floor(Math.log2(mask)), previousMask = mask ^ (1 << last)
      const previous = byMask.get(previousMask)!
      if (!previous.commit) {
        byMask.set(mask, { outcome: { sessions: sessionIds, state: 'conflict', output: previous.outcome.output } })
        continue
      }
      const input = inputs[last]
      const merge = await git(['merge-tree', '--write-tree', previous.commit, input], 1)
      if (merge.code === 1) {
        byMask.set(mask, { outcome: { sessions: sessionIds, state: 'conflict', output: merge.stdout.trim().slice(0, maxOutput) } })
        continue
      }
      const tree = merge.stdout.trim()
      if (!objectId.test(tree)) throw new Error('Git did not return a merged tree.')
      const combined = await commit(tree, previous.commit, input)
      const outcome: RepositoryCheckGroup = { sessions: sessionIds, tree, ...await checkTree(tree) }
      const prerequisites = [...byMask]
        .filter(([subset]) => (subset & mask) === subset)
        .map(([, entry]) => entry.outcome)
      if (sessionIds.length > 1 && outcome.state === 'failed' && prerequisites.every(entry => entry.state === 'passed')) {
        const repeat = await checkTree(tree)
        outcome.repeated = repeat.state === 'failed' && repeat.exitCode === outcome.exitCode && repeat.output === outcome.output
      }
      byMask.set(mask, { commit: combined, outcome })
    }
    const groups = [...byMask.values()]
      .map(entry => entry.outcome)
      .sort((a, b) => a.sessions.length - b.sessions.length)
    const state = verificationState(baseline, groups)
    const stale = await inputsChanged()
    const result: RepositoryCheckResult = { target, snapshots, check, state, groups, checkedAt: Date.now(), stale }
    if (!stale) {
      cache.set(key, result)
      if (cache.size > 12) cache.delete(cache.keys().next().value!)
    }
    return result
  } finally { await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined) }
}
