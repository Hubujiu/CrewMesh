import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GitAuthorSettings, GitRepositorySource } from '../shared/assistant'
import { gitEnvironment, githubCloneEnvironment, githubCloneUrl, validateGitSource } from './git-source.ts'
import type { GitRepositoryCache } from './git-repository-cache'

const run = promisify(execFile)

async function git(args: string[], signal?: AbortSignal, protocol?: 'https' | 'file', extraEnv?: NodeJS.ProcessEnv): Promise<void> {
  const transport = protocol ? ['-c', 'protocol.' + protocol + '.allow=always'] : []
  const longPaths = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []
  await run('git', ['-c', 'protocol.allow=never', ...transport, ...longPaths, '-c', 'credential.helper=', ...args], {
    env: { ...gitEnvironment(), ...extraEnv }, signal, timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true
  })
}

async function assertAbsent(path: string): Promise<void> {
  try { await lstat(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw new Error('Managed checkout destination already exists')
}

/** Create an isolated managed clone. The destination must be a new absolute path. */
export async function checkoutGitWorkspace(sourceInput: GitRepositorySource, destination: string, author?: GitAuthorSettings, signal?: AbortSignal, githubToken?: string, repositoryCache?: { cache: GitRepositoryCache; scope: string }, options: { branch?: string; finalDestination?: string } = {}): Promise<void> {
  signal?.throwIfAborted()
  const source = validateGitSource(sourceInput)
  const githubEnv = source.kind === 'github' ? githubCloneEnvironment(source.repository, githubToken ?? '') : undefined
  if (!isAbsolute(destination) || resolve(destination) !== destination || !basename(destination)) throw new Error('Invalid managed checkout destination')
  const parent = dirname(destination)
  const realParent = await realpath(parent)
  if (resolve(realParent).toLowerCase() !== resolve(parent).toLowerCase()) throw new Error('Managed checkout parent must not be a symlink')
  await assertAbsent(destination)
  if (author) {
    for (const value of [author.name, author.email, author.coauthor]) {
      if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid Git author settings')
    }
    if (author.coauthor && !/^[^<>]+ <[^<>\s]+>$/.test(author.coauthor)) throw new Error('Invalid co-author')
  }
  // Keep the staging checkout short enough for Git for Windows' internal Git directory limit.
  const temporary = await mkdtemp(join(parent, '.og-'))
  const clone = join(temporary, 'repo')
  try {
    const hooks = join(temporary, 'empty-hooks')
    await mkdir(hooks)
    const cloneUrl = source.kind === 'github' ? githubCloneUrl(source.repository) : source.kind === 'url' ? source.url : source.path
    const cloneFrom = async (cachePath?: string) => {
      try {
        const branchArgs = options.branch ? [`--branch=${options.branch}`] : []
        await git(['-c', `core.hooksPath=${hooks}`, 'clone', '--no-recurse-submodules', '--no-local', '--template=', ...branchArgs, '--', cachePath ?? cloneUrl, clone], signal, cachePath || source.kind === 'local' ? 'file' : 'https', cachePath ? undefined : githubEnv)
        if (options.branch) await git(['-C', clone, 'show-ref', '--verify', `refs/remotes/origin/${options.branch}`], signal)
        if (cachePath) await git(['-C', clone, 'remote', 'set-url', 'origin', cloneUrl], signal)
      } catch (error) {
        if (source.kind === 'github') throw new Error('GitHub 仓库克隆失败，请检查仓库和凭据。')
        throw error
      }
      await git(['-C', clone, 'config', '--local', '--', 'core.hooksPath', join(options.finalDestination ?? destination, '.git', 'hooks')], signal)
      if (process.platform === 'win32') await git(['-C', clone, 'config', '--local', '--', 'core.longpaths', 'true'], signal)
      if (author?.name) await git(['-C', clone, 'config', '--local', '--', 'user.name', author.name], signal)
      if (author?.email) await git(['-C', clone, 'config', '--local', '--', 'user.email', author.email], signal)
      if (author?.coauthor) {
        const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`
        const hook = `#!/bin/sh\ntrailer=${quote(`Co-authored-by: ${author.coauthor}`)}\nif ! grep -F -i -x -- "$trailer" "$1" >/dev/null; then\n  printf '\\n%s\\n' "$trailer" >> "$1"\nfi\n`
        await mkdir(join(clone, '.git', 'hooks'), { recursive: true })
        await writeFile(join(clone, '.git', 'hooks', 'commit-msg'), hook, { mode: 0o755, flag: 'wx' })
      }
      signal?.throwIfAborted()
      await assertAbsent(destination)
      signal?.throwIfAborted()
      await rename(clone, destination)
    }
    if (repositoryCache && source.kind !== 'local') await repositoryCache.cache.withRepository(source, githubToken, repositoryCache.scope, signal, cloneFrom)
    else await cloneFrom()
  } finally {
    await removeCheckoutStaging(temporary, realParent)
  }
}

async function removeCheckoutStaging(temporary: string, realParent: string) {
  // Only remove the directory we created, while it is still a real child of the verified parent.
  try {
    const info = await lstat(temporary)
    if (info.isDirectory() && !info.isSymbolicLink() && dirname(await realpath(temporary)).toLowerCase() === realParent.toLowerCase()) {
      await rm(temporary, { recursive: true, force: true })
    }
  } catch { /* leave uncertain paths untouched */ }
}

export async function checkoutGitWorkspaceGroup(items: { source: GitRepositorySource; folder: string; branch?: string; token?: string }[], destination: string,
  author?: GitAuthorSettings, signal?: AbortSignal, repositoryCache?: { cache: GitRepositoryCache; scope: string }): Promise<void> {
  signal?.throwIfAborted()
  if (!isAbsolute(destination) || resolve(destination) !== destination || !basename(destination) || !items.length ||
    new Set(items.map(item => item.folder.toLowerCase())).size !== items.length || items.some(item => !/^[a-z0-9_-]{1,64}$/i.test(item.folder))) {
    throw new Error('Invalid managed checkout group')
  }
  const parent = dirname(destination)
  const realParent = await realpath(parent)
  if (resolve(realParent).toLowerCase() !== resolve(parent).toLowerCase()) throw new Error('Managed checkout parent must not be a symlink')
  await assertAbsent(destination)
  const staging = await mkdtemp(join(parent, '.og-group-'))
  try {
    for (const { source, folder, branch, token } of items) {
      await checkoutGitWorkspace(source, join(staging, folder), author, signal, token, repositoryCache, { branch, finalDestination: join(destination, folder) })
    }
    await assertAbsent(destination)
    signal?.throwIfAborted()
    await rename(staging, destination)
  } finally {
    await removeCheckoutStaging(staging, realParent)
  }
}






