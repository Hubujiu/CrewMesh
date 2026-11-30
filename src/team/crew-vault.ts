import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import type { CrewConnectionKind, CrewConnectionSecret, CrewConnectionView, CrewOAuthConfiguration } from '../shared/crew-integrations.js'

export interface CrewConnectionRecord extends CrewConnectionView {
  organizationId: string
  ownerId: string
  revision: string
  sealed?: string
}

export interface OAuthCrewSecret {
  type: 'oauth'
  tokenUrl: string
  clientId: string
  clientSecret?: string
  accessToken: string
  refreshToken?: string
  expiresAt: number
}

function text(value: unknown, maximum: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\x00-\x1f\x7f]/.test(value)) throw new Error(`${label}无效。`)
  return value.trim()
}

function token(value: unknown) { return text(value, 16_384, '凭据') }

export function crewAuthorization(secret: CrewConnectionSecret | OAuthCrewSecret): string | undefined {
  if (secret.type === 'none') return undefined
  if (secret.type === 'basic') return 'Basic ' + Buffer.from(`${secret.username}:${secret.token}`).toString('base64')
  return 'Bearer ' + (secret.type === 'oauth' ? secret.accessToken : secret.token)
}

export class CrewVault {
  private readonly key?: Buffer
  private readonly origins: Set<string>
  readonly publicOrigin?: string

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const raw = env.CREWMESH_CREW_VAULT_KEY?.trim()
    if (raw) {
      const key = Buffer.from(raw, 'base64')
      if (key.length !== 32 || key.toString('base64') !== raw) throw new Error('CREWMESH_CREW_VAULT_KEY must be a Base64-encoded 32-byte key.')
      this.key = key
    }
    this.origins = new Set((env.CREWMESH_CREW_TRUSTED_ORIGINS ?? '').split(',').filter(value => value.trim()).map(value => {
      const url = this.parseUrl(value.trim())
      if (url.pathname !== '/') throw new Error('CREWMESH_CREW_TRUSTED_ORIGINS accepts origins without paths.')
      return url.origin
    }))
    const publicUrl = env.CREWMESH_CREW_PUBLIC_URL?.trim()
    if (publicUrl) {
      const url = this.parseUrl(publicUrl)
      if (url.pathname !== '/') throw new Error('CREWMESH_CREW_PUBLIC_URL must be an origin without a path.')
      this.publicOrigin = url.origin
    }
  }

  get enabled() { return !!this.key }

  private parseUrl(input: string) {
    let url: URL
    try { url = new URL(input) } catch { throw new Error('请输入有效的连接地址。') }
    const local = url.hostname === '127.0.0.1' || url.hostname === '[::1]'
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash || /%(?:0[0-9a-f]|1[0-9a-f]|7f|2f|5c)/i.test(url.pathname)) {
      throw new Error('连接地址须使用 HTTPS，并且不含凭据、查询参数或片段。')
    }
    return url
  }

  endpoint(value: unknown, kind: CrewConnectionKind | 'oauth') {
    const url = this.parseUrl(text(value, 2_048, '连接地址'))
    const standardGit = kind === 'git' && (url.origin === 'https://github.com' || url.origin === 'https://gitlab.com')
    if (!standardGit && !this.origins.has(url.origin)) throw new Error('此连接地址未列入团队服务的受信任来源。')
    if (kind === 'git' && (url.pathname === '/' || !/^\/(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\/?$/.test(url.pathname))) throw new Error('请输入完整的 Git 仓库地址。')
    const endpoint = kind === 'git' ? url.href.replace(/\/$/, '').replace(/(?:\.git)?$/, '.git') : url.href
    if (endpoint.length > 2_048) throw new Error('连接地址过长。')
    return endpoint
  }

  connection(input: { id?: string; name: string; kind: CrewConnectionKind; url: string; secret?: CrewConnectionSecret }, organizationId: string, ownerId: string, prior?: CrewConnectionRecord) {
    if (input.kind !== 'mcp' && input.kind !== 'git') throw new Error('连接类型无效。')
    const url = this.endpoint(input.url, input.kind), name = text(input.name, 80, '连接名称')
    const record: CrewConnectionRecord = { id: prior?.id ?? randomUUID(), organizationId, ownerId, revision: randomUUID(), name, kind: input.kind, url, authentication: 'none' }
    if (prior && prior.kind === record.kind && prior.url === record.url && input.secret === undefined) {
      return { ...record, authentication: prior.authentication, sealed: prior.sealed }
    }
    const auth = input.secret
    if (auth === undefined || auth?.type === 'none') return record
    if (auth?.type !== 'bearer' && auth?.type !== 'basic') throw new Error('凭据类型无效。')
    const secret: CrewConnectionSecret = auth.type === 'bearer' ? { type: 'bearer', token: token(auth.token) }
      : { type: 'basic', username: text(auth.username, 160, '用户名'), token: token(auth.token) }
    if (secret.type === 'basic' && secret.username.includes(':')) throw new Error('用户名无效。')
    return this.updateSecret(record, secret)
  }

  oauth(value: CrewOAuthConfiguration): CrewOAuthConfiguration {
    if (!value || typeof value !== 'object') throw new Error('OAuth 配置无效。')
    return {
      authorizationUrl: this.endpoint(value.authorizationUrl, 'oauth'), tokenUrl: this.endpoint(value.tokenUrl, 'oauth'), clientId: text(value.clientId, 250, 'OAuth Client ID'),
      ...(value.clientSecret ? { clientSecret: token(value.clientSecret) } : {}), ...(value.scope ? { scope: text(value.scope, 500, 'OAuth 权限范围') } : {}),
    }
  }

  private scope(record: CrewConnectionRecord) { return JSON.stringify(['crew-vault-1', record.organizationId, record.ownerId, record.id, record.kind, record.url]) }

  seal(value: unknown, context: string) {
    if (!this.key) throw new Error('团队服务尚未配置个人密钥库。')
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(context))
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
    return ['1', ...[iv, cipher.getAuthTag(), encrypted].map(data => data.toString('base64url'))].join('.')
  }

  open<T>(value: string, context: string): T {
    try {
      const [version, iv, tag, encrypted, extra] = value.split('.')
      if (!this.key || version !== '1' || extra !== undefined || !encrypted) throw new Error()
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'))
      decipher.setAAD(Buffer.from(context)); decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8')) as T
    } catch { throw new Error('连接凭据无法读取，请重新授权。') }
  }

  updateSecret(record: CrewConnectionRecord, secret: CrewConnectionSecret | OAuthCrewSecret): CrewConnectionRecord {
    return { ...record, authentication: secret.type, sealed: secret.type === 'none' ? undefined : this.seal(secret, this.scope(record)) }
  }

  credential(record: CrewConnectionRecord): CrewConnectionSecret | OAuthCrewSecret {
    this.endpoint(record.url, record.kind)
    return record.sealed ? this.open(record.sealed, this.scope(record)) : { type: 'none' }
  }
}

export function crewConnectionView({ id, kind, name, url, authentication }: CrewConnectionRecord): CrewConnectionView {
  return { id, kind, name, url, authentication }
}
