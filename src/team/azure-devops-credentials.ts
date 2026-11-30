import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { AzureDevOpsError } from './azure-devops-api.js'
import type { AzureDevOpsApi, AzureGrant } from './azure-devops-api.js'

export const azureStateHash = (value: string) => createHash('sha256').update(value).digest('base64url')

export class AzureDevOpsCredentials {
  private readonly key?: Buffer
  private application?: AzureGrant
  private requesting?: Promise<string>

  constructor(private readonly api: AzureDevOpsApi, rawKey: string | undefined) {
    if (rawKey && /^[A-Za-z0-9+/]{43}=$/.test(rawKey)) {
      const key = Buffer.from(rawKey, 'base64')
      if (key.length === 32 && key.toString('base64') === rawKey) this.key = key
    }
  }

  get configured() { return this.api.configured && !!this.key }

  seal(value: string, context: string): string {
    if (!this.key) throw new AzureDevOpsError(400, '请先配置 Azure 凭据加密密钥。')
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(context))
    const content = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), content].map(item => item.toString('base64url')).join('.')
  }

  open(value: string, context: string): string {
    try {
      const [iv, tag, content, trailing] = value.split('.')
      if (!this.key || trailing !== undefined) throw new Error()
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'))
      decipher.setAAD(Buffer.from(context))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(content, 'base64url')), decipher.final()]).toString('utf8')
    } catch {
      throw new AzureDevOpsError(401, 'Azure 凭据读取失败，请重新连接。')
    }
  }

  async applicationToken() {
    if (!this.configured) throw new AzureDevOpsError(400, '团队服务尚未配置 Azure 应用和凭据加密密钥。')
    if (this.application && this.application.expiresAt - 30_000 > Date.now()) return this.application.accessToken
    if (this.requesting) return this.requesting
    this.requesting = this.api.applicationToken().then(grant => {
      this.application = grant
      return grant.accessToken
    }).finally(() => { this.requesting = undefined })
    return this.requesting
  }
}
