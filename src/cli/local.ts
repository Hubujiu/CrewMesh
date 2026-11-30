import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectCore } from '../core/client.ts'
import { crewMeshProfile, needsWindowsHomeMigration, windowsCrewMeshHome } from '../core/profile.ts'

export async function openLocalCli(env: NodeJS.ProcessEnv, callbacks: Pick<Parameters<typeof connectCore>[0], 'handle' | 'event'> = {}) {
  if (needsWindowsHomeMigration(env)) {
    const { migrateWindowsHome } = await import('../core/home-migration.js')
    await migrateWindowsHome(windowsCrewMeshHome(env))
  }
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const portable = join(root, '..', '..', 'CrewMeshCli.cmd')
  const bundled = basename(resolve(root)) === 'app' && basename(dirname(resolve(root))) === 'resources'
  const agentCliPath = process.platform === 'win32'
    ? (bundled && existsSync(portable) ? portable : join(root, 'scripts', 'CrewMeshCli-dev.cmd'))
    : undefined
  return connectCore({ profile: crewMeshProfile(env), cliEntry: join(root, 'out', 'team-server', 'cli', 'main.js'),
    executable: process.execPath, agentCliPath, env, ...callbacks })
}
