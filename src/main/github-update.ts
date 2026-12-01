import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { promisify } from 'node:util'
import type { UpdateCheckResult } from '../shared/application-api'
import { isNewerRelease, releaseVersionParts } from '../shared/release-version.ts'

const repository = 'Hubujiu/CrewMesh'
const releasePage = `https://github.com/${repository}/releases`
const latestRelease = `https://api.github.com/repos/${repository}/releases/latest`
const run = promisify(execFile)
const maxPackageSize = 1024 ** 3
const packageDirectory = 'CrewMesh-win32-x64'

type GitHubRelease = {
  tag_name?: string
  assets?: Array<{ name?: string; state?: string; size?: number; digest?: string }>
}
type UpdateFetch = (url: string, options?: RequestInit) => Promise<Response>

export async function findGitHubUpdate(current: string, request: UpdateFetch) {
  const response = await request(latestRelease, {
    headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit',
    redirect: 'error', signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`GitHub responded with HTTP ${response.status}`)
  const release = await response.json() as GitHubRelease
  const version = release.tag_name?.slice(1)
  if (!release.tag_name?.startsWith('v') || !releaseVersionParts(version) || !version) throw new Error('Invalid release tag')
  if (!isNewerRelease(version, current)) return undefined
  const name = `CrewMesh-${version}-win-x64.zip`
  const asset = Array.isArray(release.assets) ? release.assets.find(entry => entry?.name === name && entry.state === 'uploaded') : undefined
  const digest = /^sha256:([a-f0-9]{64})$/.exec(asset?.digest ?? '')?.[1]
  const size = asset?.size ?? 0
  if (!digest || !Number.isSafeInteger(size) || size <= 0 || size > maxPackageSize) throw new Error('Invalid Windows release asset')
  return {
    version, digest, size, releaseUrl: `${releasePage}/tag/v${version}`,
    downloadUrl: `${releasePage}/download/v${version}/${name}`,
  }
}

export async function checkGitHubUpdates(current: string, request: UpdateFetch, canInstall: boolean): Promise<UpdateCheckResult> {
  try {
    const update = await findGitHubUpdate(current, request)
    return update ? { status: 'available', version: update.version, releaseUrl: update.releaseUrl, canInstall } : { status: 'current' }
  } catch {
    return { status: 'error', message: '暂时无法从 GitHub 检查更新，请稍后重试。' }
  }
}

type GitHubUpdate = NonNullable<Awaited<ReturnType<typeof findGitHubUpdate>>>

export async function downloadGitHubUpdate(update: GitHubUpdate, destination: string, request: UpdateFetch) {
  const options = { credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(30 * 60_000) } as const
  let response = await request(update.downloadUrl, options)
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const asset = new URL(response.headers.get('location') ?? '')
    await response.body?.cancel()
    if (asset.origin !== 'https://release-assets.githubusercontent.com' || asset.username || asset.password) {
      throw new Error('Invalid GitHub download redirect')
    }
    response = await request(asset.href, { ...options, redirect: 'error' })
  }
  if (response.status !== 200 || !response.body) throw new Error(`GitHub download returned HTTP ${response.status}`)

  const hash = createHash('sha256')
  let bytes = 0
  const verify = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length
      if (bytes > update.size) return done(new Error('The download exceeds the published package size'))
      hash.update(chunk)
      done(null, chunk)
    },
    flush(done) {
      if (bytes !== update.size || hash.digest('hex') !== update.digest) return done(new Error('The download failed SHA-256 verification'))
      done()
    },
  })
  const body = response.body as NodeReadableStream<Uint8Array>
  await pipeline(Readable.fromWeb(body), verify, createWriteStream(destination, { flags: 'wx' }), { signal: options.signal })
}

export async function installGitHubUpdate(home: string, version: string, current: string, request: UpdateFetch, download: UpdateFetch): Promise<string> {
  const update = await findGitHubUpdate(current, request)
  if (!update || update.version !== version) throw new Error('发布版本已变更，请重新检查更新。')
  const staging = await mkdtemp(join(tmpdir(), 'CrewMesh-update-'))
  try {
    const archive = join(staging, 'CrewMesh.zip')
    await downloadGitHubUpdate(update, archive, download)
    const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    await run(join(system, 'tar.exe'), ['-xf', archive, '-C', staging], { windowsHide: true, timeout: 300_000 })
    const folder = join(staging, packageDirectory)
    const manifest = JSON.parse(await readFile(join(folder, 'CrewMesh-install.json'), 'utf8'))
    if (manifest.version !== update.version) throw new Error('安装包版本与 GitHub 发布版本不一致。')
    await run(join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(folder, 'install-crewmesh.ps1'), '-Update',
    ], { windowsHide: true })
    const selected = (await readFile(join(home, 'bin', 'current-release.txt'), 'utf8')).trim()
    if (!/^[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{16}$/.test(selected) || !selected.startsWith(`${update.version}-`)) {
      throw new Error('安装完成后无法找到新版本。')
    }
    return join(home, 'releases', selected, 'CrewMesh.exe')
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}
