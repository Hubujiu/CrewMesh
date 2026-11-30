import type { LocalMachineInfo, LocalStorageCategories } from '../shared/application-api'
import { access, lstat, opendir, stat } from 'node:fs/promises'
import { availableParallelism, arch, freemem, platform, release, totalmem } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import spawn from 'cross-spawn'

// Report the first matching path for fixed tool names without running the binaries.
export async function localMachineInfo(probeVersions = false): Promise<LocalMachineInfo> {
  const directories = (process.env.PATH ?? '').split(delimiter).filter(path => isAbsolute(path)).slice(0, 100)
  async function exists(name: string) {
    const candidates = process.platform === 'win32' ? (name === 'npm' ? ['npm.cmd', 'npm.exe'] : [`${name}.exe`, `${name}.cmd`]) : [name]
    for (const directory of directories) for (const candidate of candidates) {
      const path = join(directory, candidate)
      // Windows Store execution aliases can open the Store rather than Python.
      if (process.platform === 'win32' && name === 'python' && /(?:^|[\\/])WindowsApps(?:[\\/]|$)/i.test(path)) continue
      try { await access(path); if ((await stat(path)).isFile()) return path } catch { /* absent or inaccessible */ }
    }
    return undefined
  }
  const names = ['node', 'npm', 'bun', 'git', 'python', 'uv'] as const
  const paths = await Promise.all(names.map(exists))
  const toolPaths = Object.fromEntries(names.map((name, index) => [name, paths[index]])) as LocalMachineInfo['toolPaths']
  const tools = Object.fromEntries(names.map(name => [name, !!toolPaths[name]])) as LocalMachineInfo['tools']
  const versions = probeVersions ? await Promise.all(paths.map(path => path ? probeVersion(path) : undefined)) : undefined
  const toolVersions = versions && Object.fromEntries(names.flatMap((name, index) => versions[index] ? [[name, versions[index]]] : []))
  return { platform: platform(), release: release(), architecture: arch(), logicalCores: availableParallelism(), totalMemory: totalmem(), freeMemory: freemem(), tools, toolPaths, toolVersions }
}

function probeVersion(path: string): Promise<string | undefined> {
  return new Promise(resolve => {
    let output = ''
    let outputBytes = 0
    let done = false
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CREWMESH_|ELECTRON_)/i.test(key)))
    const child = spawn(path, ['--version'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const finish = (value?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.stdout?.destroy()
      child.stderr?.destroy()
      resolve(value)
    }
    const timer = setTimeout(() => { child.kill(); finish() }, 2000)
    const collect = (chunk: Buffer) => {
      outputBytes += chunk.length
      if (outputBytes > 4096) { child.kill(); finish(); return }
      output += chunk.toString('utf8')
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.on('error', () => finish())
    child.on('close', code => {
      // Accept a bare version or a conventional tool-prefixed version, never arbitrary output.
      const line = output.split(/\r?\n/).map(value => value.trim().match(/^((?:(?:node|npm|bun|git version|python|uv)\s+)?v?\d+\.\d+(?:\.[\w-]+)*(?:[-+][\w.-]+)?)(?: \([\w .-]+\))?$/i)?.[1]).find(Boolean)
      finish(code === 0 ? line : undefined)
    })
  })
}

// Measure only fixed application-owned entries. Never follow symlinks or scan user-chosen workspaces.
export async function measureOwnedData(dataDir: string): Promise<{ bytes: number; incomplete: boolean; categories: LocalStorageCategories }> {
  const categories: LocalStorageCategories = { history: 0, skills: 0, workspaces: 0 }
  const roots: [name: string, category: keyof LocalStorageCategories, directory: boolean][] = [
    ['runtime-workspaces', 'workspaces', true], ['skills', 'skills', true],
    ['execution-cache.json', 'history', false], ['workspace-accounts.json', 'history', false], ['notification-preferences.json', 'history', false],
  ]
  const stack = roots.map(([name, category, directory]) => ({ path: join(dataDir, name), category, directory }))
  let count = 0
  let incomplete = false
  const limit = 20_000
  while (stack.length && count < limit) {
    const { path, category, directory } = stack.pop()!
    count++
    try {
      const entry = await lstat(path)
      if (entry.isSymbolicLink()) continue
      if (entry.isFile()) categories[category] += entry.size
      else if (directory && entry.isDirectory()) {
        for await (const child of await opendir(path)) {
          if (count + stack.length >= limit) { incomplete = true; break }
          stack.push({ path: join(path, child.name), category, directory: true })
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') incomplete = true
    }
  }
  if (stack.length) incomplete = true
  return { bytes: categories.history + categories.skills + categories.workspaces, incomplete, categories }
}
