import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CredentialEncryption } from '../main/codex-launch-settings'

const prefix = Buffer.from('CMS1')
const privateMode = 0o600

// The local core owns this profile exclusively. CLI sessions must survive a cold start without a desktop keyring.
function sessionKey(profile: string): Buffer {
  const path = join(profile, 'session.key')
  let descriptor: number
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const pending = join(profile, 'session.key.' + randomUUID() + '.tmp')
    const key = randomBytes(32)
    try {
      writeFileSync(pending, key, { flag: 'wx', mode: privateMode, flush: true })
      renameSync(pending, path)
      return key
    } finally { rmSync(pending, { force: true }) }
  }
  try {
    const info = fstatSync(descriptor)
    if (!info.isFile() || info.uid !== process.geteuid?.() || info.nlink !== 1 || info.size !== 32 || (info.mode & 0o077) !== 0) {
      throw new Error('登录密钥必须仅由当前用户读写。')
    }
    return readFileSync(descriptor)
  } finally { closeSync(descriptor) }
}

export function sessionCredentials(profile: string, native: CredentialEncryption): CredentialEncryption {
  if (process.platform === 'win32') return native
  return {
    isEncryptionAvailable: () => true,
    encryptString(value) {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', sessionKey(profile), nonce)
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return Buffer.concat([prefix, nonce, cipher.getAuthTag(), data])
    },
    decryptString(value) {
      if (!value.subarray(0, 4).equals(prefix)) return native.decryptString(value)
      const decipher = createDecipheriv('aes-256-gcm', sessionKey(profile), value.subarray(4, 16))
      decipher.setAuthTag(value.subarray(16, 32))
      return Buffer.concat([decipher.update(value.subarray(32)), decipher.final()]).toString('utf8')
    },
  }
}
