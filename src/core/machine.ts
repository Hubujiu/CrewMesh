import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { daemonLoginArgument, daemonLoginItem, DesktopMachineDaemon, machineDaemonCli } from '../main/machine-daemon'
import { sameStoragePath } from '../main/storage-files'
import { windowsCrewMeshHome } from './profile.ts'

const run = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const approved = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'

export function createMachineController(profile: string, version: string) {
  const entry = fileURLToPath(new URL('../../out/team-server/cli/main.js', import.meta.url))
  const settings = join(profile, 'machine-daemon.json')
  if (process.platform !== 'win32' || !existsSync(entry)) return new DesktopMachineDaemon(settings, version)
  const reg = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
  const query = (key: string) => spawnSync(reg, ['query', key, '/v', daemonLoginItem], { windowsHide: true, encoding: 'utf8', timeout: 3000 }).stdout ?? ''
  const bundledCommand = `"${process.execPath}" "${entry}" app daemon-login`
  const { home, profile: defaultProfile } = windowsCrewMeshHome()
  const launcher = join(home, 'bin', 'crewmesh.exe')
  const command = sameStoragePath(profile, defaultProfile) && existsSync(launcher) ? `"${launcher}" app daemon-login` : bundledCommand
  const previous = fileURLToPath(new URL('../../../../CrewMesh.exe', import.meta.url))
  const matches = [command, bundledCommand, `"${previous}" ${daemonLoginArgument}`, `${previous} ${daemonLoginArgument}`].map(value => value.toLowerCase())
  return new DesktopMachineDaemon(settings, version, machineDaemonCli(process.execPath, entry), {
    active() {
      const current = /REG_SZ\s+([^\r\n]+)/.exec(query(run))?.[1].trim().toLowerCase()
      const disabled = /REG_BINARY\s+(?:03|07)/i.test(query(approved))
      return !disabled && !!current && matches.includes(current)
    },
    set(enabled) {
      const args = enabled ? ['add', run, '/v', daemonLoginItem, '/t', 'REG_SZ', '/d', command, '/f']
        : ['delete', run, '/v', daemonLoginItem, '/f']
      if (spawnSync(reg, args, { windowsHide: true, timeout: 3000 }).status !== 0 && enabled) {
        throw new Error('Windows 未保存登录启动设置。')
      }
      if (enabled) spawnSync(reg, ['delete', approved, '/v', daemonLoginItem, '/f'], { windowsHide: true, timeout: 3000 })
    },
  })
}
