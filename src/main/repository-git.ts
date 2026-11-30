import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { RepositoryChange } from '../shared/repository-collaboration'
import { gitEnvironment } from './git-source'

export const objectId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i
const run = promisify(execFile)
const noHooks = process.platform === 'win32' ? 'NUL' : '/dev/null'

export interface RepositoryDirectory {
  root: string
  common: string
  cwd: string
  head: string
  ref?: string
}

export async function repositoryGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv, signal?: AbortSignal, allowedExit = 0) {
  try {
    const { stdout, stderr } = await run('git', ['--no-optional-locks', '-c', 'core.longpaths=true', '-c', 'core.fsmonitor=false',
      '-c', `core.hooksPath=${noHooks}`, '-c', 'protocol.allow=never', '-C', cwd, ...args], {
      env: { ...gitEnvironment(), GIT_NO_REPLACE_OBJECTS: '1', ...env }, signal, windowsHide: true, timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
    })
    return { code: 0, stdout, stderr }
  } catch (error) {
    const result = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    if (allowedExit && Number(result.code) === allowedExit) return { code: allowedExit, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
    signal?.throwIfAborted()
    // Git errors can include local paths and repository configuration. Keep them out of peer tool responses.
    throw new Error(`Git ${args[0]} failed.`)
  }
}

export function repositoryPathKey(path: string): string {
  return process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
}

export function repositoryRelative(path: string): boolean {
  return !!path && path.length <= 4096 && !/[\\:\u0000-\u001f]/.test(path) &&
    path.split('/').every(part => !!part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

function contains(root: string, path: string) {
  const rel = relative(root, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

export async function identifyRepository(path: string): Promise<RepositoryDirectory | undefined> {
  try {
    const cwd = await realpath(path)
    const { stdout } = await repositoryGit(cwd, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', 'HEAD'])
    const [gitRoot, gitCommon, head] = stdout.trimEnd().split(/\r?\n/)
    if (!gitRoot || !gitCommon || !objectId.test(head ?? '')) return
    const [root, common] = await Promise.all([realpath(gitRoot), realpath(gitCommon)])
    if (!contains(root, cwd)) return
    const branch = await repositoryGit(cwd, ['symbolic-ref', '-q', 'HEAD'], undefined, undefined, 1)
    return { cwd, root, common, head, ref: branch.code === 0 ? branch.stdout.trim() : undefined }
  } catch { return undefined }
}

export async function createSessionWorktree(source: RepositoryDirectory, destination: string, id: string, base = source.head) {
  if (!/^[a-z0-9-]{1,64}$/i.test(id) || !objectId.test(base) || contains(source.root, destination)) throw new Error('Invalid session worktree location or base.')
  const parent = dirname(destination)
  await mkdir(parent, { recursive: true })
  if (repositoryPathKey(await realpath(parent)) !== repositoryPathKey(parent)) throw new Error('Invalid session worktree parent.')
  const branch = `crewmesh/session-${id}`
  const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!existing) await repositoryGit(source.root, ['worktree', 'add', '-b', branch, '--', destination, base])
  const worktree = await identifyRepository(destination)
  if (existing?.isSymbolicLink() || !worktree || repositoryPathKey(worktree.common) !== repositoryPathKey(source.common) ||
      worktree.ref !== `refs/heads/${branch}` || repositoryPathKey(worktree.root) !== repositoryPathKey(destination)) {
    throw new Error('Session worktree could not be verified.')
  }
  const cwd = join(worktree.root, relative(source.root, source.cwd))
  return (await stat(cwd).catch(() => undefined))?.isDirectory() ? cwd : worktree.root
}

const entries = (value: string) => value.split('\0').filter(Boolean)
const maxObservedFiles = 250
const maxFileBytes = 8 * 1024 * 1024

async function hashWorktreeFile(root: string, path: string) {
  const file = join(root, path)
  try {
    const info = await lstat(file)
    if (info.isSymbolicLink()) {
      const { readlink } = await import('node:fs/promises')
      return (await readlink(file)).slice(0, 4096)
    }
    if (!info.isFile() || info.size > maxFileBytes || !contains(root, await realpath(file))) return undefined
    const hash = createHash('sha256').update(`${info.mode}\0`)
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    return hash.digest('hex')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'deleted'
    return undefined
  }
}

export interface RepositoryActivity {
  head: string
  changes: (Omit<RepositoryChange, 'attribution'> & { fingerprint: string })[]
  partial: boolean
}

export async function observeRepository(directory: RepositoryDirectory, base: string): Promise<RepositoryActivity> {
  if (!objectId.test(base)) throw new Error('Invalid Git base.')
  const { root } = directory
  const diff = ['diff', '--name-only', '-z', '--no-ext-diff', '--no-textconv', '--no-renames']
  const [head, staged, unstaged, untracked, committed, index] = await Promise.all([
    repositoryGit(root, ['rev-parse', '--verify', 'HEAD']), repositoryGit(root, [...diff, '--cached', '--']),
    repositoryGit(root, [...diff, '--']), repositoryGit(root, ['ls-files', '-z', '--others', '--exclude-standard']),
    repositoryGit(root, [...diff, base, 'HEAD', '--']), repositoryGit(root, ['ls-files', '--stage', '-z']),
  ])
  const [stagedPaths, unstagedPaths, untrackedPaths, committedPaths] = [staged, unstaged, untracked, committed].map(value => new Set(entries(value.stdout)))
  const all = [...new Set([...stagedPaths, ...unstagedPaths, ...untrackedPaths, ...committedPaths])].sort()
  const indexByPath = new Map<string, string>()
  for (const entry of entries(index.stdout)) {
    const tab = entry.indexOf('\t')
    const path = entry.slice(tab + 1)
    if (stagedPaths.has(path)) indexByPath.set(path, (indexByPath.get(path) ?? '') + entry.slice(0, tab))
  }
  const selected = all.filter(repositoryRelative).slice(0, maxObservedFiles)
  let partial = selected.length !== all.length
  const changes: RepositoryActivity['changes'] = []
  for (let i = 0; i < selected.length; i += 12) {
    changes.push(...await Promise.all(selected.slice(i, i + 12).map(async path => {
      const hash = await hashWorktreeFile(root, path)
      if (hash === undefined) partial = true
      return { path, staged: stagedPaths.has(path), unstaged: unstagedPaths.has(path), untracked: untrackedPaths.has(path),
        committed: committedPaths.has(path), fingerprint: JSON.stringify([hash, indexByPath.get(path)]) }
    })))
  }
  return { head: head.stdout.trim(), changes, partial }
}

export async function readRepositoryText(root: string, path: string, revision?: string) {
  if (!repositoryRelative(path)) return
  try {
    if (revision) {
      if (!objectId.test(revision)) return
      const spec = `${revision}:${path}`
      const type = await repositoryGit(root, ['cat-file', '-t', spec])
      if (type.stdout.trim() !== 'blob') return
      const blob = await repositoryGit(root, ['cat-file', 'blob', spec])
      return blob.stdout.length <= 512_000 && !blob.stdout.includes('\0') ? blob.stdout : undefined
    }
    const file = join(root, path)
    if (!contains(root, await realpath(file))) return
    const info = await lstat(file)
    if (!info.isFile() || info.size > 512_000) return
    const text = await readFile(file, 'utf8')
    return text.includes('\0') ? undefined : text
  } catch { return undefined }
}
