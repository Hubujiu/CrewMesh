import { createHash, randomUUID } from 'node:crypto'
import { constants, renameSync } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { connectorCatalog, findConnector, isSkillHubSourceUrl, isValidSkillSourceUrl, maxSkillBytes, skillCatalog, spaceSkillNameKey } from '../shared/ecosystem'
import type { MarketSkillState, SkillPackageRevision, SpaceSkillDetail, SpaceSkillInput } from '../shared/ecosystem'
import { encodeSupportFile, formatSkillMarkdown, maxPackageBytes, maxPackageFiles, maxSupportFileBytes, validatePackagePath, validateSupportFiles } from '../shared/skill-package'
import { grokListingSlug } from '../shared/grok-market'

const validSkillId = /^(?:market-[a-z0-9-]+|local-[a-f0-9-]{36})$/
const metadataPrefix = /^---\nname: ("[^\n]+")\ndescription: ("[^\n]*")\n(?:addedById: ("[^\n]+")\n)?(?:sourceUrl: ("[^\n]+")\n)?(?:sourceVersion: ("[^\n]+")\n)?---\n\n/
const connectorCredentials = new Map<string, string>()

export interface MarketPackage {
  id: string
  input: Omit<SpaceSkillInput, 'id'>
  sourceVersion?: string
}

export function marketPackage(reference: string | MarketPackage): MarketPackage {
  if (typeof reference !== 'string') return reference
  const input = skillCatalog.find(skill => skill.id === reference)
  if (!input) throw new Error('找不到所选市场技能。')
  return { id: `market-${input.id}`, input }
}

async function readSkillFile(path: string, maximum: number): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW))
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maximum) throw new Error('技能文件超过限制或不可用。')
    const data = Buffer.alloc(maximum + 1)
    const { bytesRead } = await file.read(data, 0, data.length, 0)
    if (bytesRead > maximum || bytesRead !== info.size) throw new Error('技能文件已变化或超过限制。')
    return data.subarray(0, bytesRead)
  } finally { await file.close() }
}

function packageRevision(input: Pick<SpaceSkillInput, 'name' | 'description' | 'body' | 'supportFiles'>): SkillPackageRevision {
  const files = validateSupportFiles(input.supportFiles ?? [], 0).sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')))
  const hash = createHash('sha256')
  const part = (value: string | Buffer) => {
    const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : value
    hash.update(`${bytes.length}:`).update(bytes)
  }
  part('crewmesh-skill-package-v1')
  part(input.name.trim()); part(input.description.trim()); part(input.body.trim())
  for (const file of files) { part(file.path); part(file.bytes) }
  return { fileCount: files.length + 1, revision: hash.digest('hex') }
}

export function loadConnectorCredentials() {
  for (const [variable, value] of Object.entries(process.env)) {
    const key = variable.toUpperCase()
    if (/^CREWMESH_(?:JIRA_(?:SITE|EMAIL|API_TOKEN)|LINEAR_API_KEY|SLACK_NOTIFY_WEBHOOK)(?:_[A-F0-9]{12})?$/.test(key) || connectorCatalog.some(item => key === item.tokenVariable ||
      (key.startsWith(item.tokenVariable + '_') && /^[A-F0-9]{12}$/.test(key.slice(item.tokenVariable.length + 1))))) {
      if (value) connectorCredentials.set(key, value)
      delete process.env[variable]
    }
  }
}

export function connectorCredential(variable: string): string | undefined {
  return connectorCredentials.get(variable)
}

export class SkillLibrary {
  private readonly batchLocks = new Map<string, Promise<void>>()
  private readonly marketLocks = new Map<string, Promise<void>>()
  constructor(private readonly root: string) {}

  private scopedDirectory(context: string, spaceId: string) {
    return join(this.root, createHash('sha256').update(JSON.stringify([context, spaceId])).digest('hex'))
  }

  private async skillIds(context: string, spaceId: string) {
    const root = this.scopedDirectory(context, spaceId)
    const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return entries.filter(entry => entry.isDirectory() && validSkillId.test(entry.name)).map(entry => entry.name)
  }

  async list(context: string, spaceId: string): Promise<SpaceSkillDetail[]> {
    const skills = await Promise.all((await this.skillIds(context, spaceId))
      .map(id => this.read(context, spaceId, id).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined
        throw error
      })))
    return skills.filter((skill): skill is SpaceSkillDetail => !!skill)
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }

  private async readManifest(context: string, spaceId: string, id: string) {
    if (typeof id !== 'string' || !validSkillId.test(id)) throw new Error('技能标识无效。')
    const scoped = this.scopedDirectory(context, spaceId)
    const scopedInfo = await lstat(scoped)
    if (!scopedInfo.isDirectory() || scopedInfo.isSymbolicLink()) throw new Error('技能目录无效。')
    const path = join(scoped, id, 'SKILL.md')
    const directory = await lstat(dirname(path))
    if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('技能目录无效。')
    const info = await lstat(path)
    if (!info.isFile() || info.size > maxSkillBytes) throw new Error('无法读取技能库中的 SKILL.md。')
    const file = new TextDecoder('utf-8', { fatal: true }).decode(await readSkillFile(path, maxSkillBytes))
    const metadata = metadataPrefix.exec(file)
    if (!metadata || Buffer.byteLength(file, 'utf8') > maxSkillBytes) throw new Error('无法读取技能库中的 SKILL.md。')
    const sourceUrl: unknown = metadata[4] ? JSON.parse(metadata[4]) : undefined
    const sourceVersion: unknown = metadata[5] ? JSON.parse(metadata[5]) : undefined
    const isSkillHub = id.startsWith('market-skillhub-') && isSkillHubSourceUrl(sourceUrl)
    const isGrok = id.startsWith('market-grok-') && typeof sourceUrl === 'string' && !!grokListingSlug(sourceUrl)
    if (sourceUrl !== undefined && !isValidSkillSourceUrl(sourceUrl) && !isSkillHub && !isGrok) throw new Error('技能来源链接无效。')
    if (sourceVersion !== undefined && ((!isSkillHub && !isGrok) || typeof sourceVersion !== 'string' || !sourceVersion || sourceVersion.length > 80 || /[\r\n\0]/.test(sourceVersion))) throw new Error('技能来源版本无效。')
    const item = {
      path, libraryId: id, source: id.startsWith('market-') ? 'market' as const : 'library' as const,
      name: JSON.parse(metadata[1]) as string, description: JSON.parse(metadata[2]) as string,
      ...(metadata[3] ? { addedById: JSON.parse(metadata[3]) as string } : {}),
      ...(typeof sourceUrl === 'string' ? { sourceUrl } : {}),
      ...(typeof sourceVersion === 'string' ? { sourceVersion } : {}), body: file.slice(metadata[0].length).trimEnd(),
    }
    return { item, size: info.size }
  }

  async read(context: string, spaceId: string, id: string): Promise<SpaceSkillDetail> {
    const { item, size } = await this.readManifest(context, spaceId, id)
    const { path } = item
    const folder = dirname(path)
    const stack: string[] = ['']; const files: { path: string; encoding: 'utf8' | 'base64'; content: string; size: number }[] = []
    let total = size; let visited = 0
    while (stack.length) {
      const relative = stack.pop()!
      for (const entry of await readdir(join(folder, relative), { withFileTypes: true })) {
        if (++visited > maxPackageFiles * 12) throw new Error('技能目录文件过多。')
        const name = relative ? `${relative}/${entry.name}` : entry.name
        if (name === 'SKILL.md') continue
        validatePackagePath(name)
        const item = await lstat(join(folder, ...name.split('/')))
        if (item.isSymbolicLink()) throw new Error('技能目录不能包含链接。')
        if (item.isDirectory()) stack.push(name)
        else if (item.isFile() && item.size <= maxSupportFileBytes) {
          total += item.size
          if (files.length >= maxPackageFiles - 1 || total > maxPackageBytes) throw new Error('技能包超过大小或文件数量限制。')
          files.push(encodeSupportFile(name, await readSkillFile(join(folder, ...name.split('/')), maxSupportFileBytes)))
        } else throw new Error('技能目录包含不支持的文件。')
      }
    }
    validateSupportFiles(files, size)
    files.sort((a, b) => a.path.localeCompare(b.path))
    return { ...item, fileCount: files.length + 1, supportFiles: files }
  }

  async save(context: string, spaceId: string, input: SpaceSkillInput, addedById?: string): Promise<SpaceSkillDetail> {
    if (!input || (input.id !== undefined && (
      typeof input.id !== 'string' || !input.id.startsWith('local-') || !validSkillId.test(input.id)
    ))) throw new Error('只能编辑自己创建的技能。')
    if (input.sourceUrl !== undefined && !isValidSkillSourceUrl(input.sourceUrl)) throw new Error('技能来源链接无效。')
    if (input.id && input.supportFiles !== undefined) throw new Error('编辑技能时不能替换支持文件。')
    const previous = input.id ? await this.read(context, spaceId, input.id) : undefined
    return this.write(context, spaceId, input.id ?? `local-${randomUUID()}`, input, previous ? previous.addedById : addedById, previous ? previous.sourceUrl : input.sourceUrl, previous?.supportFiles)
  }

  async saveBatchItem(context: string, spaceId: string, requestId: string, input: SpaceSkillInput, addedById: string, authorize?: () => void): Promise<SpaceSkillDetail> {
    if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId) ||
        !input || input.id !== undefined || typeof input.name !== 'string' || typeof input.description !== 'string' || typeof input.body !== 'string') {
      throw new Error('导入请求无效。')
    }
    if (input.sourceUrl !== undefined && !isValidSkillSourceUrl(input.sourceUrl)) throw new Error('技能来源链接无效。')
    const key = JSON.stringify([context, spaceId])
    const previous = this.batchLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>(resolve => { release = resolve })
    this.batchLocks.set(key, next)
    await previous
    try {
      authorize?.()
      const id = `local-${requestId}`
      const existingIds = await this.skillIds(context, spaceId)
      const match = existingIds.includes(id) ? await this.read(context, spaceId, id) : undefined
      if (match) {
        const savedFiles = validateSupportFiles(match.supportFiles ?? [], 0)
        const incomingFiles = new Map(validateSupportFiles(input.supportFiles ?? [], 0).map(file => [file.path, file.bytes]))
        if (match.name !== input.name.trim() || match.description !== input.description.trim() || match.body !== input.body.trim() ||
            match.sourceUrl !== input.sourceUrl || savedFiles.length !== incomingFiles.size ||
            !savedFiles.every(file => incomingFiles.get(file.path)?.equals(file.bytes))) {
          throw new Error('导入请求已用于不同的技能内容。')
        }
        authorize?.()
        return match
      }
      const nameKey = spaceSkillNameKey(input.name)
      const existing = await Promise.all(existingIds.map(existingId => this.readManifest(context, spaceId, existingId)))
      if (!nameKey || existing.some(({ item }) => spaceSkillNameKey(item.name) === nameKey)) throw new Error('技能库中已存在同名技能。')
      return await this.write(context, spaceId, id, input, addedById, input.sourceUrl, undefined, authorize)
    } finally {
      release()
      if (this.batchLocks.get(key) === next) this.batchLocks.delete(key)
    }
  }

  async marketSkillState(context: string, spaceId: string | null, reference: string | MarketPackage): Promise<MarketSkillState> {
    const { id, input } = marketPackage(reference)
    const catalog = packageRevision(input)
    const installed = spaceId === null ? undefined : await this.installedMarketSkill(context, spaceId, id)
    return installed ? { catalog, installed: {
      ...packageRevision({ ...installed, description: installed.description ?? '' }), libraryId: installed.libraryId, path: installed.path,
      ...(installed.sourceVersion ? { sourceVersion: installed.sourceVersion } : {}),
    } } : { catalog }
  }

  private async installedMarketSkill(context: string, spaceId: string, id: string): Promise<SpaceSkillDetail | undefined> {
    const directory = this.scopedDirectory(context, spaceId)
    try {
      const root = await lstat(directory)
      if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('技能目录无效。')
      await lstat(join(directory, id))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
    return this.read(context, spaceId, id)
  }

  async install(context: string, spaceId: string, reference: string | MarketPackage, addedById?: string, authorize?: () => void): Promise<SpaceSkillDetail> {
    const { id, input, sourceVersion } = marketPackage(reference)
    const key = JSON.stringify([context, spaceId, id])
    const previousLock = this.marketLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>(resolve => { release = resolve })
    this.marketLocks.set(key, next)
    await previousLock
    try {
      authorize?.()
      const previous = await this.installedMarketSkill(context, spaceId, id)
      authorize?.()
      if (previous) return previous
      const result = await this.write(context, spaceId, id, input, addedById, input.sourceUrl, undefined, authorize, sourceVersion)
      authorize?.()
      return result
    } finally {
      release()
      if (this.marketLocks.get(key) === next) this.marketLocks.delete(key)
    }
  }

  private async write(context: string, spaceId: string, id: string, input: SpaceSkillInput, addedById?: string, sourceUrl?: string, existingFiles?: SpaceSkillDetail['supportFiles'], beforeCommit?: () => void, sourceVersion?: string): Promise<SpaceSkillDetail> {
    const { name, description, body } = input
    if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\r\n\0]/.test(name) ||
      typeof description !== 'string' || description.length > 240 || /[\r\n\0]/.test(description) ||
      typeof body !== 'string' || !body.trim() || body.includes('\0')) throw new Error('请填写有效的技能名称、简介和正文。')
    if (addedById !== undefined && (typeof addedById !== 'string' || !addedById || addedById.length > 160 || /[\r\n\0]/.test(addedById))) throw new Error('技能添加者无效。')
    const content = formatSkillMarkdown(input, addedById, sourceUrl, sourceVersion)
    if (Buffer.byteLength(content, 'utf8') > maxSkillBytes) throw new Error('保存后的技能文件超过 16 KB，请缩短名称、简介或正文。')
    const root = this.scopedDirectory(context, spaceId)
    const folder = join(root, id)
    const path = join(folder, 'SKILL.md')
    const support = validateSupportFiles(existingFiles ?? input.supportFiles ?? [], Buffer.byteLength(content, 'utf8'))
    const commit = (staged: string, destination: string) => {
      if (!beforeCommit) return rename(staged, destination)
      beforeCommit()
      renameSync(staged, destination)
    }
    await mkdir(root, { recursive: true })
    const rootInfo = await lstat(root)
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('技能目录无效。')
    if (!input.id || id.startsWith('market-')) {
      const staging = join(root, `.skill-${randomUUID()}.tmp`)
      await mkdir(staging)
      try {
        await writeFile(join(staging, 'SKILL.md'), content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
        for (const item of support) {
          const destination = join(staging, ...item.path.split('/'))
          await mkdir(dirname(destination), { recursive: true })
          await writeFile(destination, item.bytes, { mode: 0o600, flag: 'wx' })
        }
        await commit(staging, folder)
      } finally { await rm(staging, { recursive: true, force: true }) }
      return this.read(context, spaceId, id)
    }
    const temporary = join(root, `.skill-edit-${randomUUID()}.tmp`)
    await mkdir(dirname(path), { recursive: true })
    try {
      await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      await commit(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
    return this.read(context, spaceId, id)
  }
}

export function accountCredentialVariable(base: string, accountId: string): string {
  const suffix = createHash('sha256').update(accountId).digest('hex').slice(0, 12).toUpperCase()
  return `${base}_${suffix}`
}

export function connectorTokenVariable(id: string, accountId: string): string {
  const connector = findConnector(id)
  if (!connector) throw new Error('所选连接器不可用。')
  return accountCredentialVariable(connector.tokenVariable, accountId)
}

export function connectorIsConfigured(tokenVariable: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(connectorCredential(tokenVariable) ?? '')
}

async function readInitialization(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('连接器返回了空响应。')
  const decoder = new TextDecoder()
  const stream = response.headers.get('content-type')?.includes('text/event-stream')
  const maxBytes = 64 * 1024
  let received = 0
  let raw = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        if (!stream) return JSON.parse(raw + decoder.decode())
        throw new Error('连接器结束了响应流。')
      }
      received += value.byteLength
      if (received > maxBytes) throw new Error('连接器响应超出大小限制。')
      raw += decoder.decode(value, { stream: true })
      if (stream) {
        const events = raw.split(/\r?\n\r?\n/)
        raw = events.pop() ?? ''
        for (const event of events) {
          const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
          if (!data) continue
          const message = JSON.parse(data)
          if (message?.id === 1) return message
        }
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

export async function checkConnector(id: string, tokenVariable: string, request: typeof fetch = fetch): Promise<void> {
  const connector = findConnector(id)
  if (!connector) throw new Error('所选连接器不可用。')
  if (!connectorIsConfigured(tokenVariable)) throw new Error(`请配置有效的 ${tokenVariable} 后重新启动 CrewMesh。`)
  const token = connectorCredential(tokenVariable)!
  if (id === 'crewmesh-notion') {
    let response: Response
    try { response = await request('https://api.notion.com/v1/search', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' }, body: JSON.stringify({ page_size: 1 }) }) }
    catch { throw new Error('无法连接 Notion，请检查网络后重试。') }
    if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw new Error(`Notion 授权检测失败（HTTP ${response.status}），请检查令牌及页面共享权限。`) }
    let reply: unknown
    try { reply = await readInitialization(response) } catch { throw new Error('Notion 返回了无效响应。') }
    if (!reply || typeof reply !== 'object' || !Array.isArray((reply as { results?: unknown }).results)) throw new Error('Notion 返回了无效响应。')
    return
  }
  const signal = AbortSignal.timeout(7_000)
  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  let response: Response
  try {
    response = await request(connector.endpoint, {
      method: 'POST', headers, signal, redirect: 'error',
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize', params: {
          protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'CrewMesh', version: '0.1' },
        },
      }),
    })
  } catch {
    throw new Error('无法连接到 GitHub MCP。请检查网络并重试。')
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)
    if (response.status === 401 || response.status === 403) throw new Error('GitHub 拒绝了授权，请确认令牌有效且具有所需仓库的只读权限。')
    if (response.status === 429) throw new Error('GitHub 请求过多，请稍后重试。')
    throw new Error(`GitHub MCP 返回了 HTTP ${response.status}。`)
  }
  let reply: unknown
  try { reply = await readInitialization(response) }
  catch { throw new Error('GitHub MCP 没有完成初始化，请检查服务状态后重试。') }
  const message = reply as { id?: number; result?: { protocolVersion?: string; capabilities?: { tools?: unknown } } } | null
  const version = message?.result?.protocolVersion
  if (message?.id !== 1 || typeof version !== 'string' || !message.result?.capabilities?.tools) {
    throw new Error('GitHub MCP 未提供可用工具。')
  }
  const session = response.headers.get('mcp-session-id')
  if (session) void request(connector.endpoint, {
    method: 'DELETE', redirect: 'error', signal,
    headers: { ...headers, 'mcp-session-id': session, 'mcp-protocol-version': version },
  }).then(result => result.body?.cancel()).catch(() => undefined)
}
