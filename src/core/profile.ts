import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const homeMigrationMarker = '.home-migration-v1'
export const homeMigrationCommand = 'migrate-home'

export function windowsCrewMeshHome(env = process.env) {
  const user = env.USERPROFILE || homedir()
  const home = resolve(user, '.crewmesh')
  return {
    home,
    profile: join(home, 'data'),
    legacyProfile: resolve(env.APPDATA || join(user, 'AppData', 'Roaming'), 'CrewMesh'),
    legacyMachine: resolve(env.LOCALAPPDATA || join(user, 'AppData', 'Local'), 'CrewMesh', 'machine-daemon'),
  }
}

export function needsWindowsHomeMigration(env = process.env): boolean {
  if (process.platform !== 'win32' || env.CREWMESH_PROFILE_DIR) return false
  return !lstatSync(join(windowsCrewMeshHome(env).profile, homeMigrationMarker), { throwIfNoEntry: false })?.isFile()
}

export function crewMeshProfile(env = process.env): string {
  if (env.CREWMESH_PROFILE_DIR) return resolve(env.CREWMESH_PROFILE_DIR)
  if (process.platform === 'win32') return windowsCrewMeshHome(env).profile
  const home = homedir()
  const root = process.platform === 'darwin' ? join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || join(home, '.config')
  return join(root, 'CrewMesh')
}
