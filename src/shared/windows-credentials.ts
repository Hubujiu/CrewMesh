import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

export function protectWindowsData(value: Buffer, decrypt = false): Buffer {
  const root = process.env.SystemRoot || process.env.SYSTEMROOT
  const failure = 'Unable to access the Windows credential store.'
  if (process.platform !== 'win32' || !root) throw new Error(failure)
  const action = decrypt ? 'Unprotect' : 'Protect'
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $r=[Security.Cryptography.ProtectedData]::${action}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))`
  const result = spawnSync(join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], {
      input: value.toString('base64'), encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024, timeout: 5000,
      env: { SystemRoot: root, WINDIR: root },
    })
  if (result.status !== 0 || !result.stdout?.trim()) throw new Error(failure)
  return Buffer.from(result.stdout.trim(), 'base64')
}
