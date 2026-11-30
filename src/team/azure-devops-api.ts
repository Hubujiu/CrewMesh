const resource = '499b84ac-1321-427f-aa17-267ca6975798'
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const orgPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/
const object = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
const id = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const uuid = (v: unknown): v is string => typeof v === 'string' && guid.test(v)
const bounded = (v: unknown, max = 8192): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !/[\r\n\0]/.test(v)
const time = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : 0)
export class AzureDevOpsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
const bad = () => new AzureDevOpsError(502, 'Azure DevOps 返回了无法确认的响应。')
export interface AzureIdentity {
  id: string
  name: string
}
export interface AzureGrant {
  accessToken: string
  refreshToken: string
  expiresAt: number
}
export interface AzureProject {
  id: string
  name: string
  visibility: 'private' | 'public'
}
export interface AzureRepository {
  id: string
  name: string
  projectId: string
}
export interface AzureWorkItem {
  id: number
  rev: number
  project: string
  type: string
  title: string
  description: string
  state: string
  updatedAt: number
  author?: AzureIdentity
  assignedTo?: AzureIdentity
  tags?: string[]
}
export interface AzureThread {
  id: number
  comments: { id: number; body: string; author?: AzureIdentity }[]
  deleted: boolean
}
export interface AzurePullRequest {
  id: number
  repositoryId: string
  projectId: string
  title: string
  description: string
  status: string
  author?: AzureIdentity
  sourceRefName?: string
  draft?: boolean
}
export interface AzureCommit {
  id: string
  comment: string
  authorName: string
}
export type AzureWorkItemInput = {
  type?: string
  title?: string
  description?: string
  state?: string
  assignedTo?: string
  tag?: string
}

export function createAzureDevOpsApi(options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {}) {
  const env = options.env ?? process.env,
    tenant = env.CREWMESH_AZURE_TENANT_ID ?? '',
    client = env.CREWMESH_AZURE_CLIENT_ID ?? '',
    secret = env.CREWMESH_AZURE_CLIENT_SECRET ?? ''
  const configured = uuid(tenant) && uuid(client) && bounded(secret, 4096)
  const ensure = () => {
    if (!configured) throw new AzureDevOpsError(400, '请配置 Azure Entra 应用凭据。')
  }
  const org = (value: string) => {
    if (!orgPattern.test(value)) throw new AzureDevOpsError(400, 'Azure DevOps 组织名称无效。')
    return value
  }
  const project = (value: string) => {
    if (!uuid(value)) throw new AzureDevOpsError(400, 'Azure 项目 ID 无效。')
    return value
  }
  const repo = (value: string) => {
    if (!uuid(value)) throw new AzureDevOpsError(400, 'Azure 仓库 ID 无效。')
    return value
  }
  const numeric = (value: number) => {
    if (!id(value)) throw new AzureDevOpsError(400, 'Azure 资源 ID 无效。')
    return value
  }
  const redirect = (value: string) => {
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || url.username || url.password || url.hash || value.length > 2048)
        throw 0
      return value
    } catch {
      throw new AzureDevOpsError(400, 'OAuth 回调地址无效。')
    }
  }
  async function fetchJson(url: string, init: RequestInit) {
    let response: Response
    try {
      response = await (options.fetch ?? fetch)(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
    } catch {
      throw new AzureDevOpsError(503, '无法连接 Microsoft 服务。')
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new AzureDevOpsError(response.status, `Microsoft 服务请求失败（HTTP ${response.status}）。`)
    }
    if (!response.body || response.status === 204) return { value: undefined, continuation: undefined }
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const part = await reader.read()
        if (part.done) break
        size += part.value.byteLength
        if (size > 4 * 1024 * 1024) throw bad()
        chunks.push(part.value)
      }
      const body = Buffer.concat(chunks).toString('utf8')
      return {
        value: body.trim() ? (JSON.parse(body) as unknown) : undefined,
        continuation: response.headers.get('x-ms-continuationtoken') ?? undefined,
      }
    } catch (error) {
      void reader.cancel().catch(() => {})
      throw error instanceof AzureDevOpsError ? error : bad()
    } finally {
      reader.releaseLock()
    }
  }
  async function tokenRequest(params: Record<string, string>) {
    ensure()
    const form = new URLSearchParams({ client_id: client, client_secret: secret, ...params })
    const result = object(
      (
        await fetchJson(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
          body: form,
        })
      ).value,
    )
    if (
      !bounded(result?.access_token, 32768) ||
      typeof result?.expires_in !== 'number' ||
      result.expires_in <= 0 ||
      result.expires_in > 86400
    )
      throw bad()
    return {
      accessToken: result.access_token,
      refreshToken: bounded(result.refresh_token, 32768) ? result.refresh_token : '',
      expiresAt: Date.now() + result.expires_in * 1000,
    }
  }
  async function request(
    organization: string,
    token: string,
    path: string,
    method = 'GET',
    data?: unknown,
    query: Record<string, string | number> = {},
    contentType = 'application/json',
  ) {
    if (!bounded(token, 32768) || !path.startsWith('/'))
      throw new AzureDevOpsError(400, 'Azure 访问令牌无效。')
    const body = data === undefined ? undefined : JSON.stringify(data)
    if (body && Buffer.byteLength(body) > 1024 * 1024) throw new AzureDevOpsError(400, 'Azure 请求内容过大。')
    const params = new URLSearchParams({
      ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])),
      'api-version': '7.1',
    })
    return fetchJson(`https://dev.azure.com/${org(organization)}${path}?${params}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': contentType }),
      },
      body,
    })
  }
  const identity = (v: unknown): AzureIdentity | undefined => {
    const x = object(v),
      name = x?.displayName ?? x?.providerDisplayName
    return x && uuid(x.id) && bounded(name, 512) ? { id: x.id, name } : undefined
  }
  const normalizeProject = (v: unknown): AzureProject => {
    const x = object(v)
    if (
      !x ||
      !uuid(x.id) ||
      !bounded(x.name, 512) ||
      (x.visibility !== 'private' && x.visibility !== 'public')
    )
      throw bad()
    return { id: x.id, name: x.name, visibility: x.visibility }
  }
  const list = (v: unknown): unknown[] => {
    const x = object(v)
    if (!Array.isArray(x?.value) || x.value.length > 1000) throw bad()
    return x.value
  }
  async function projectInfo(organization: string, token: string, projectId: string) {
    const result = normalizeProject(
      (await request(organization, token, `/_apis/projects/${project(projectId)}`)).value,
    )
    if (result.id.toLowerCase() !== projectId.toLowerCase()) throw bad()
    return result
  }
  const normalizeWork = (v: unknown, p: AzureProject): AzureWorkItem => {
    const x = object(v),
      f = object(x?.fields)
    if (
      !x ||
      !id(x.id) ||
      !id(x.rev) ||
      !f ||
      f['System.TeamProject'] !== p.name ||
      !bounded(f['System.WorkItemType'], 256) ||
      !bounded(f['System.Title'], 2048) ||
      !bounded(f['System.State'], 256)
    )
      throw bad()
    const updatedAt = time(f['System.ChangedDate'])
    if (!updatedAt) throw bad()
    return {
      id: x.id,
      rev: x.rev,
      project: p.name,
      type: f['System.WorkItemType'],
      title: f['System.Title'],
      description: typeof f['System.Description'] === 'string' ? f['System.Description'] : '',
      state: f['System.State'],
      updatedAt,
      author: identity(f['System.CreatedBy']),
      assignedTo: identity(f['System.AssignedTo']),
      tags:
        typeof f['System.Tags'] === 'string'
          ? f['System.Tags']
              .split(';')
              .map((tag) => tag.trim())
              .filter(Boolean)
          : undefined,
    }
  }
  const patch = (input: AzureWorkItemInput) =>
    Object.entries({
      'System.Title': input.title,
      'System.Description': input.description,
      'System.State': input.state,
      'System.AssignedTo': input.assignedTo,
      'System.Tags': input.tag,
    }).flatMap(([key, value]) => (value === undefined ? [] : [{ op: 'add', path: `/fields/${key}`, value }]))
  const repoPath = (projectId: string, repositoryId: string) =>
    `/${project(projectId)}/_apis/git/repositories/${repo(repositoryId)}`
  const normalizeThread = (v: unknown): AzureThread => {
    const x = object(v)
    if (!x || !id(x.id) || !Array.isArray(x.comments) || x.comments.length > 1000) throw bad()
    return {
      id: x.id,
      deleted: x.isDeleted === true,
      comments: x.comments.flatMap((v) => {
        const c = object(v)
        return c && id(c.id) && typeof c.content === 'string' && c.isDeleted !== true
          ? [{ id: c.id, body: c.content, author: identity(c.author) }]
          : []
      }),
    }
  }
  return {
    configured,
    authorizationUrl(redirectUri: string, state: string, codeChallenge: string) {
      ensure()
      if (!/^[A-Za-z0-9_-]{43,128}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge))
        throw new AzureDevOpsError(400, 'OAuth 参数无效。')
      const query = new URLSearchParams({
        client_id: client,
        response_type: 'code',
        redirect_uri: redirect(redirectUri),
        response_mode: 'query',
        scope: `${resource}/user_impersonation offline_access`,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      })
      return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${query}`
    },
    async exchangeCode(redirectUri: string, code: string, verifier: string): Promise<AzureGrant> {
      if (!bounded(code, 8192) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))
        throw new AzureDevOpsError(400, 'OAuth 授权码无效。')
      const grant = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirect(redirectUri),
        code_verifier: verifier,
        scope: `${resource}/user_impersonation offline_access`,
      })
      if (!grant.refreshToken) throw bad()
      return grant
    },
    async refresh(refreshToken: string): Promise<AzureGrant> {
      if (!bounded(refreshToken, 32768)) throw new AzureDevOpsError(400, '刷新令牌无效。')
      const grant = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        scope: `${resource}/user_impersonation offline_access`,
      })
      if (!grant.refreshToken) throw bad()
      return grant
    },
    async applicationToken() {
      return tokenRequest({ grant_type: 'client_credentials', scope: `${resource}/.default` })
    },
    async identity(organization: string, token: string) {
      return (
        identity(
          object((await request(organization, token, '/_apis/connectionData')).value)?.authenticatedUser,
        ) ??
        (() => {
          throw bad()
        })()
      )
    },
    project: projectInfo,
    async projects(organization: string, token: string) {
      const values: AzureProject[] = []
      let continuation: string | undefined
      for (let i = 0; i < 50; i++) {
        const result = await request(organization, token, '/_apis/projects', 'GET', undefined, {
          $top: 100,
          ...(continuation ? { continuationToken: continuation } : {}),
        })
        values.push(...list(result.value).map(normalizeProject))
        if (!result.continuation) return values
        if (!bounded(result.continuation, 512) || result.continuation === continuation) throw bad()
        continuation = result.continuation
      }
      throw bad()
    },
    async repositories(organization: string, token: string, projectId: string) {
      return list(
        (await request(organization, token, `/${project(projectId)}/_apis/git/repositories`)).value,
      ).map((value) => {
        const x = object(value),
          p = object(x?.project)
        if (
          !x ||
          !uuid(x.id) ||
          !bounded(x.name, 512) ||
          !uuid(p?.id) ||
          p.id.toLowerCase() !== projectId.toLowerCase()
        )
          throw bad()
        return { id: x.id, name: x.name, projectId: p.id } as AzureRepository
      })
    },
    async createHook(
      organization: string,
      token: string,
      input: { eventType: string; projectId: string; repositoryId?: string; url: string; secret: string },
    ) {
      const supported = [
        'workitem.created',
        'workitem.updated',
        'git.push',
        'git.pullrequest.created',
        'git.pullrequest.updated',
        'git.pullrequest.merged',
      ]
      if (!supported.includes(input.eventType) || !/^[a-z0-9_-]{43}$/i.test(input.secret))
        throw new AzureDevOpsError(400, 'Azure Webhook 参数无效。')
      const publisherInputs = {
        projectId: project(input.projectId),
        ...(input.repositoryId ? { repository: repo(input.repositoryId) } : {}),
      }
      const consumerInputs = {
        url: redirect(input.url),
        basicAuthUsername: 'crewmesh',
        basicAuthPassword: input.secret,
        resourceDetailsToSend: '',
        messagesToSend: 'none',
        detailedMessagesToSend: 'none',
      }
      const value = object(
        (
          await request(organization, token, '/_apis/hooks/subscriptions', 'POST', {
            publisherId: 'tfs',
            eventType: input.eventType,
            resourceVersion: '1.0',
            consumerId: 'webHooks',
            consumerActionId: 'httpRequest',
            publisherInputs,
            consumerInputs,
          })
        ).value,
      )
      if (!uuid(value?.id)) throw bad()
      return value.id
    },
    async deleteHook(organization: string, token: string, hookId: string) {
      if (!uuid(hookId)) throw new AzureDevOpsError(400, 'Azure WebHook ID 无效。')
      try {
        await request(organization, token, `/_apis/hooks/subscriptions/${hookId}`, 'DELETE')
      } catch (error) {
        if (!(error instanceof AzureDevOpsError && error.status === 404)) throw error
      }
    },
    async workItem(organization: string, token: string, projectId: string, workId: number) {
      const p = await projectInfo(organization, token, projectId)
      const result = normalizeWork(
        (await request(organization, token, `/${projectId}/_apis/wit/workitems/${numeric(workId)}`)).value,
        p,
      )
      if (result.id !== workId) throw bad()
      return result
    },
    async workItems(organization: string, token: string, projectId: string, cursor: number) {
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new AzureDevOpsError(400, 'Azure 游标无效。')
      const p = await projectInfo(organization, token, projectId)
      const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] > ${cursor} ORDER BY [System.Id] ASC`
      const raw = object(
        (await request(organization, token, `/${projectId}/_apis/wit/wiql`, 'POST', { query }, { $top: 100 }))
          .value,
      )
      if (!Array.isArray(raw?.workItems) || raw.workItems.length > 100) throw bad()
      const ids = raw.workItems.map((value) => object(value)?.id)
      if (ids.some((v, i) => !id(v) || v <= (i ? Number(ids[i - 1]) : cursor))) throw bad()
      if (!ids.length) return { values: [] as AzureWorkItem[], next: undefined }
      const batch = list(
        (await request(organization, token, `/${projectId}/_apis/wit/workitemsbatch`, 'POST', { ids })).value,
      ).map((v) => normalizeWork(v, p))
      if (batch.length !== ids.length || batch.some((v) => !ids.includes(v.id))) throw bad()
      return {
        values: batch.sort((a, b) => a.id - b.id),
        next: ids.length === 100 ? Number(ids.at(-1)) : undefined,
      }
    },
    async createWorkItem(organization: string, token: string, projectId: string, input: AzureWorkItemInput) {
      if (!bounded(input.type, 128) || (input.tag !== undefined && !/^[a-z0-9-]{1,128}$/.test(input.tag)))
        throw new AzureDevOpsError(400, '工作项类型或标签无效。')
      const p = await projectInfo(organization, token, projectId)
      return normalizeWork(
        (
          await request(
            organization,
            token,
            `/${projectId}/_apis/wit/workitems/$${encodeURIComponent(input.type)}`,
            'POST',
            patch(input),
            {},
            'application/json-patch+json',
          )
        ).value,
        p,
      )
    },
    async updateWorkItem(
      organization: string,
      token: string,
      projectId: string,
      workId: number,
      revision: number,
      input: AzureWorkItemInput,
    ) {
      if (input.tag !== undefined) throw new AzureDevOpsError(400, '不能通过更新覆盖标签。')
      const p = await projectInfo(organization, token, projectId)
      const value = normalizeWork(
        (
          await request(
            organization,
            token,
            `/${projectId}/_apis/wit/workitems/${numeric(workId)}`,
            'PATCH',
            [{ op: 'test', path: '/rev', value: numeric(revision) }, ...patch(input)],
            {},
            'application/json-patch+json',
          )
        ).value,
        p,
      )
      if (value.id !== workId) throw bad()
      return value
    },
    async workItemTypes(organization: string, token: string, projectId: string) {
      return list(
        (await request(organization, token, `/${project(projectId)}/_apis/wit/workitemtypes`)).value,
      ).map((v) => {
        const x = object(v)
        if (!bounded(x?.name, 128)) throw bad()
        return { name: x.name }
      })
    },
    async workItemStates(organization: string, token: string, projectId: string, type: string) {
      if (!bounded(type, 128)) throw new AzureDevOpsError(400, '工作项类型无效。')
      return list(
        (
          await request(
            organization,
            token,
            `/${project(projectId)}/_apis/wit/workitemtypes/${encodeURIComponent(type)}/states`,
          )
        ).value,
      ).map((v) => {
        const x = object(v)
        if (!bounded(x?.name, 128) || !bounded(x?.category, 128)) throw bad()
        return { name: x.name, category: x.category }
      })
    },
    async findWorkItemByTag(organization: string, token: string, projectId: string, tag: string) {
      if (!/^[a-z0-9-]{1,128}$/.test(tag)) throw new AzureDevOpsError(400, '工作项标签无效。')
      const p = await projectInfo(organization, token, projectId)
      const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS '${tag}' ORDER BY [System.Id] ASC`
      const raw = object(
        (await request(organization, token, `/${projectId}/_apis/wit/wiql`, 'POST', { query }, { $top: 100 }))
          .value,
      )
      if (!Array.isArray(raw?.workItems) || raw.workItems.length >= 100) throw bad()
      const ids = raw.workItems.map((v) => object(v)?.id)
      if (ids.some((v) => !id(v))) throw bad()
      if (!ids.length) return [] as AzureWorkItem[]
      const data = list(
        (await request(organization, token, `/${projectId}/_apis/wit/workitemsbatch`, 'POST', { ids })).value,
      )
      return data.flatMap((v) => {
        const item = object(v),
          fields = object(item?.fields)
        if (
          typeof fields?.['System.Tags'] !== 'string' ||
          !fields['System.Tags']
            .split(';')
            .map((t) => t.trim())
            .includes(tag)
        )
          return []
        return [normalizeWork(v, p)]
      })
    },
    async push(organization: string, token: string, projectId: string, repositoryId: string, pushId: number) {
      const x = object(
          (
            await request(
              organization,
              token,
              `${repoPath(projectId, repositoryId)}/pushes/${numeric(pushId)}`,
              'GET',
              undefined,
              { includeCommits: 100, includeRefUpdates: 'true' },
            )
          ).value,
        ),
        r = object(x?.repository),
        p = object(r?.project)
      if (
        !x ||
        x.pushId !== pushId ||
        !uuid(r?.id) ||
        r.id.toLowerCase() !== repositoryId.toLowerCase() ||
        !uuid(p?.id) ||
        p.id.toLowerCase() !== projectId.toLowerCase() ||
        !Array.isArray(x.commits) ||
        x.commits.length > 100 ||
        !Array.isArray(x.refUpdates) ||
        x.refUpdates.length > 100
      )
        throw bad()
      return {
        id: pushId,
        repositoryId: r.id,
        projectId: p.id,
        pushedBy: identity(x.pushedBy),
        date: time(x.date) || undefined,
        commits: x.commits.map((v) => {
          const c = object(v)
          if (
            !c ||
            typeof c.commitId !== 'string' ||
            !/^[a-f0-9]{40}$/i.test(c.commitId) ||
            typeof c.comment !== 'string'
          )
            throw bad()
          return { id: c.commitId, comment: c.comment }
        }),
        refs: x.refUpdates.map((v) => {
          const ref = object(v)
          if (!bounded(ref?.name, 1024)) throw bad()
          return ref.name
        }),
      }
    },
    async threads(
      organization: string,
      token: string,
      projectId: string,
      repositoryId: string,
      pullId: number,
    ) {
      return list(
        (
          await request(
            organization,
            token,
            `${repoPath(projectId, repositoryId)}/pullRequests/${numeric(pullId)}/threads`,
          )
        ).value,
      ).map(normalizeThread)
    },
    async createThread(
      organization: string,
      token: string,
      projectId: string,
      repositoryId: string,
      pullId: number,
      body: string,
    ) {
      if (!bounded(body, 65536)) throw new AzureDevOpsError(400, '评论无效。')
      return normalizeThread(
        (
          await request(
            organization,
            token,
            `${repoPath(projectId, repositoryId)}/pullRequests/${numeric(pullId)}/threads`,
            'POST',
            { comments: [{ parentCommentId: 0, content: body, commentType: 1 }], status: 1 },
          )
        ).value,
      )
    },
    async pullRequest(
      organization: string,
      token: string,
      projectId: string,
      repositoryId: string,
      pullId: number,
    ): Promise<AzurePullRequest> {
      const x = object(
          (
            await request(
              organization,
              token,
              `${repoPath(projectId, repositoryId)}/pullrequests/${numeric(pullId)}`,
            )
          ).value,
        ),
        r = object(x?.repository),
        p = object(r?.project)
      if (
        !x ||
        x.pullRequestId !== pullId ||
        !uuid(r?.id) ||
        r.id.toLowerCase() !== repositoryId.toLowerCase() ||
        !uuid(p?.id) ||
        p.id.toLowerCase() !== projectId.toLowerCase() ||
        !bounded(x.title, 2048) ||
        !bounded(x.status, 64)
      )
        throw bad()
      return {
        id: pullId,
        repositoryId: r.id,
        projectId: p.id,
        title: x.title,
        description: typeof x.description === 'string' ? x.description : '',
        status: x.status,
        author: identity(x.createdBy),
        sourceRefName: bounded(x.sourceRefName, 1024) ? x.sourceRefName : undefined,
        draft: typeof x.isDraft === 'boolean' ? x.isDraft : undefined,
      }
    },
    async commit(
      organization: string,
      token: string,
      projectId: string,
      repositoryId: string,
      sha: string,
    ): Promise<AzureCommit> {
      if (!/^[a-f0-9]{40}$/i.test(sha)) throw new AzureDevOpsError(400, '提交 ID 无效。')
      const x = object(
          (await request(organization, token, `${repoPath(projectId, repositoryId)}/commits/${sha}`)).value,
        ),
        author = object(x?.author)
      if (!x || x.commitId !== sha || typeof x.comment !== 'string') throw bad()
      return { id: sha, comment: x.comment, authorName: typeof author?.name === 'string' ? author.name : '' }
    },
  }
}

export type AzureDevOpsApi = ReturnType<typeof createAzureDevOpsApi>
