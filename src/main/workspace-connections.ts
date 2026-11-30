import type { WorkspaceConnectionChoices } from '../shared/application-api.js'
import { localTeamServer, teamServiceOrigin } from '../shared/workspace-access.js'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { parseInvitationLink } from '../shared/invitation-link.js'

export function readWorkspaceConnections(file: string): WorkspaceConnectionChoices {
  let saved: Partial<WorkspaceConnectionChoices> | null
  try { saved = JSON.parse(readFileSync(file, 'utf8')) }
  catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return { servers: [] }
    throw error
  }
  const server = typeof saved?.current === 'string' ? teamServiceOrigin(saved.current) : undefined
  const servers = new Set<string>()
  if (server) servers.add(server)
  if (Array.isArray(saved?.servers)) {
    for (const value of saved.servers) {
      const origin = typeof value === 'string' ? teamServiceOrigin(value) : undefined
      if (origin) servers.add(origin)
    }
  }
  return { current: saved?.current === null ? null : server, servers: [...servers] }
}

export function saveWorkspaceConnection(file: string, saved: WorkspaceConnectionChoices, current: string | null) {
  const servers = [...new Set([...(current ? [current] : []), ...saved.servers])]
  const next = { current, servers }
  writeFileSync(file + '.tmp', JSON.stringify(next), { encoding: 'utf8', mode: 0o600 })
  renameSync(file + '.tmp', file)
  return next
}

export function openWorkspaceConnections(file: string, defaultServer: string | undefined): WorkspaceConnectionChoices {
  const saved = readWorkspaceConnections(file)
  if (saved.current !== undefined || !defaultServer) return saved
  const server = teamServiceOrigin(defaultServer)
  if (!server) throw new Error('团队服务须使用 HTTPS 根地址，本机服务也可使用 HTTP。')
  return saveWorkspaceConnection(file, saved, server)
}

export function parseWorkspaceConnection(value: unknown) {
  if (value === null) return { server: localTeamServer }
  const address = typeof value === 'string' ? value.trim() : ''
  const invitation = parseInvitationLink(address)
  if (invitation?.server) return { server: invitation.server, invitation }

  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : 'https://' + address
  const server = address.length <= 2048 && /^https?:\/\/[^/\\\s@?#]+\/?$/i.test(url) ? teamServiceOrigin(url) : undefined
  if (!server) throw new Error('请输入服务器域名或 HTTPS 根地址。本机服务可使用 HTTP，例如 http://127.0.0.1:4718。')
  return { server }
}

export async function verifyWorkspaceConnection(server: string, transport: typeof fetch) {
  let response: Response
  try {
    response = await transport(new URL('/api/workspace', server), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'snapshot', organizationId: null }),
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new Error('无法连接团队服务。请检查服务器地址、网络和 HTTPS 证书。')
  }
  // The existing workspace API rejects an unauthenticated snapshot without changing server state.
  if (response.status === 401 && response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'application/json') {
    const payload = await response.json().catch(() => undefined)
    if (payload?.error === '请重新登录。') return
  } else {
    void response.body?.cancel().catch(() => undefined)
  }
  throw new Error('此地址未返回 CrewMesh 团队服务的登录响应。请检查服务器地址。')
}
