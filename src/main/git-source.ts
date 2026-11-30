import { isAbsolute, resolve } from 'node:path'
import type { GitRepositorySource } from '../shared/assistant'

const invalidText = /[\s\x00-\x1f\x7f]/

/** Validate syntax only; the caller must separately authorize local paths. */
export function validateGitSource(input: unknown): GitRepositorySource {
  if (!input || typeof input !== 'object') throw new Error('Invalid Git repository source')
  const source = input as Record<string, unknown>
  if (source.kind === 'github' && typeof source.repository === 'string' && source.repository.length <= 201 && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repository) && source.repository.split('/').every(part => part !== '.' && part !== '..')) {
    return { kind: 'github', repository: source.repository }
  }
  if (source.kind === 'local' && typeof source.path === 'string' && isAbsolute(source.path) && !/[\x00-\x1f\x7f]/.test(source.path)) {
    return { kind: 'local', path: resolve(source.path) }
  }
  if (source.kind === 'url' && typeof source.url === 'string' && !invalidText.test(source.url) && !source.url.includes('\\') && /^https:\/\//i.test(source.url)) {
    try {
      const url = new URL(source.url)
      if (url.protocol === 'https:' && url.hostname && !url.username && !url.password && !url.search && !url.hash && !source.url.includes('?') && !source.url.includes('#')) {
        return { kind: 'url', url: url.href }
      }
    } catch { /* invalid URL */ }
  }
  throw new Error('Invalid Git repository source')
}

export function gitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'GIT_SSL_CAINFO']) {
    if (process.env[key] !== undefined) env[key] = process.env[key]
  }
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_ASKPASS = 'echo'
  env.SSH_ASKPASS = 'echo'
  return env
}

export function githubCloneUrl(repository: string): string {
  return `https://github.com/${repository}${repository.endsWith('.git') ? '' : '.git'}`
}

export function githubRepositoryFromUrl(url: string): string | undefined {
  const repository = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/?$/.exec(url)?.[1]
  if (!repository) return
  try { validateGitSource({ kind: 'github', repository }); return repository } catch { return }
}
/** Authentication is scoped to the canonical repository URL and the Git child. */
export function githubCloneEnvironment(repository: string, token: string): NodeJS.ProcessEnv {
  const source = validateGitSource({ kind: 'github', repository })
  if (source.kind !== 'github' || !/^[A-Za-z0-9_-]{1,512}$/.test(token)) throw new Error('GitHub 凭据无效。')
  const url = githubCloneUrl(source.repository)
  return {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `http.${url}.extraHeader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
    GIT_CONFIG_KEY_1: 'http.followRedirects',
    GIT_CONFIG_VALUE_1: 'false'
  }
}
