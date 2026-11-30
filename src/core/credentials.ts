import { spawnSync } from 'node:child_process'
import { createDecipheriv } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { CredentialEncryption } from '../main/codex-launch-settings'
import { protectWindowsData } from '../shared/windows-credentials.ts'
import { coreCredentialArgument } from './protocol.ts'

export type DesktopCredentialHelper = { executable: string; appPath?: string; protected: boolean }
type HelperAction = 'encrypt' | 'decrypt'

export class CoreCredentials implements CredentialEncryption {
  private desktop?: DesktopCredentialHelper
  private chromiumKey?: Buffer
  private readonly decrypted = new Map<string, string>()

  constructor(private readonly profile: string) {}

  setDesktopHelper(helper: DesktopCredentialHelper | undefined) {
    if (process.platform === 'win32' || !helper) return
    if (typeof helper.executable !== 'string' || !isAbsolute(helper.executable) ||
        (helper.appPath !== undefined && (typeof helper.appPath !== 'string' || !isAbsolute(helper.appPath))) ||
        typeof helper.protected !== 'boolean') throw new Error('凭据服务配置无效。')
    this.desktop = helper
  }

  isEncryptionAvailable() { return process.platform === 'win32' || !!this.desktop }
  isProtected() { return process.platform === 'win32' || this.desktop?.protected === true }

  encryptString(value: string): Buffer {
    const bytes = Buffer.from(value, 'utf8')
    const cipher = process.platform === 'win32' ? protectWindowsData(bytes) : this.useDesktop('encrypt', bytes)
    this.remember(cipher.toString('base64'), value)
    return cipher
  }

  decryptString(value: Buffer): string {
    const id = value.toString('base64')
    const previous = this.decrypted.get(id)
    if (previous !== undefined) return previous
    const bytes = process.platform === 'win32' ? this.decryptWindows(value) : this.useDesktop('decrypt', value)
    const plaintext = bytes.toString('utf8')
    this.remember(id, plaintext)
    return plaintext
  }

  private remember(id: string, plaintext: string) {
    if (this.decrypted.size >= 128) this.decrypted.delete(this.decrypted.keys().next().value!)
    this.decrypted.set(id, plaintext)
  }

  private decryptWindows(value: Buffer): Buffer {
    // Older desktop releases used Chromium's per-profile AES key, protected by DPAPI.
    if (value.subarray(0, 3).toString('ascii') !== 'v10') return protectWindowsData(value, true)
    if (value.length < 31) throw new Error('保存的凭据无效。')
    if (!this.chromiumKey) {
      const state = JSON.parse(readFileSync(join(this.profile, 'Local State'), 'utf8'))
      const key = Buffer.from(state.os_crypt.encrypted_key, 'base64')
      if (key.subarray(0, 5).toString('ascii') !== 'DPAPI') throw new Error('保存的凭据密钥无效。')
      this.chromiumKey = protectWindowsData(key.subarray(5), true)
    }
    const decrypt = createDecipheriv('aes-256-gcm', this.chromiumKey, value.subarray(3, 15))
    decrypt.setAuthTag(value.subarray(-16))
    return Buffer.concat([decrypt.update(value.subarray(15, -16)), decrypt.final()])
  }

  private useDesktop(action: HelperAction, value: Buffer): Buffer {
    const helper = this.desktop
    if (!helper) throw new Error('本机系统凭据加密不可用。')
    const result = spawnSync(helper.executable, [...(helper.appPath ? [helper.appPath] : []), coreCredentialArgument], {
      input: JSON.stringify({ action, value: value.toString('base64') }), encoding: 'utf8',
      env: { ...process.env, CREWMESH_PROFILE_DIR: this.profile }, timeout: 10_000, maxBuffer: 1024 * 1024,
    })
    if (result.status !== 0 || !result.stdout) throw new Error('无法访问本机系统凭据。')
    const { value: encoded } = JSON.parse(result.stdout) as { value?: string }
    if (typeof encoded !== 'string') throw new Error('本机系统凭据响应无效。')
    return Buffer.from(encoded, 'base64')
  }
}
