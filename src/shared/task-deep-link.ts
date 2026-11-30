import { teamServiceOrigin } from './workspace-access.js'
import type { Organization } from './workspace-access.js'
import type { InvitationLink } from './invitation-link.js'
import { organizationSlug } from './organization-brand.js'

export type TaskDeepLink = { taskId: string; organizationId: string; commentId?: string }
export type IterationDeepLink = { iterationId: string; organizationId: string }
export type EpicDeepLink = { epicId: string; organizationId: string }
export type ConversationDeepLink = { conversationId: string; organizationId: string }
export type DocumentDeepLink = { documentId: string; organizationId?: string }
export type OrganizationDeepLink = { kind: 'organization'; organizationId: string; server?: string; slug?: string }
export type WorkspaceDeepLink = TaskDeepLink | IterationDeepLink | EpicDeepLink | ConversationDeepLink | DocumentDeepLink | OrganizationDeepLink
export type DesktopDeepLink = WorkspaceDeepLink | InvitationLink

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const localOrganizationId = 'device-team'

function isOrganizationId(value: string): boolean {
  return value === localOrganizationId || uuid.test(value)
}

export function formatOrganizationDeepLink(value: OrganizationDeepLink): string {
  const organizationId = value.organizationId.toLowerCase()
  const server = value.server === undefined ? undefined : teamServiceOrigin(value.server)
  if (!isOrganizationId(organizationId) ||
      (value.server !== undefined && (!server || organizationId === localOrganizationId))) throw new Error('Invalid organization link')
  if (value.slug !== undefined) {
    if (!organizationSlug(value.slug)) throw new Error('Invalid organization address')
    const query = new URLSearchParams({ id: organizationId })
    if (server) query.set('server', server)
    return `crewmesh://organization/by-slug/${value.slug}?${query}`
  }
  const path = !server && organizationId !== localOrganizationId ? `local/${organizationId}` : organizationId
  return `crewmesh://organization/${path}${server ? `?${new URLSearchParams({ server })}` : ''}`
}

export function parseOrganizationDeepLink(value: string): OrganizationDeepLink | undefined {
  if (typeof value !== 'string' || value.length > 2048) return
  if (/[\x00-\x20\x7f]/.test(value) || /%(?![0-9a-fA-F]{2})/.test(value)) return
  const match = /^crewmesh:\/\/organization\/((?:by-slug\/|local\/)?[a-zA-Z0-9-]+)(?:\?([^#]*))?$/.exec(value)
  if (!match) return
  if (match[1].startsWith('by-slug/')) {
    const slug = organizationSlug(match[1].slice('by-slug/'.length))
    if (!slug || match[2] === undefined) return
    const params = new URLSearchParams(match[2])
    const [id, ...otherIds] = params.getAll('id')
    const [address, ...otherAddresses] = params.getAll('server')
    if (!id || otherIds.length || otherAddresses.length) return
    if ([...params.keys()].some(key => key !== 'id' && key !== 'server')) return
    const organizationId = id.toLowerCase()
    if (!isOrganizationId(organizationId)) return
    if (address === undefined) return { kind: 'organization', organizationId, slug }
    if (organizationId === localOrganizationId || /[\x00-\x20\x7f]/.test(address)) return
    const server = teamServiceOrigin(address)
    return server ? { kind: 'organization', organizationId, server, slug } : undefined
  }
  if (match[1].startsWith('local/')) {
    const organizationId = match[1].slice('local/'.length).toLowerCase()
    return uuid.test(organizationId) && match[2] === undefined ? { kind: 'organization', organizationId } : undefined
  }
  const organizationId = match[1].toLowerCase()
  if (organizationId === localOrganizationId) return match[2] === undefined ? { kind: 'organization', organizationId } : undefined
  if (!uuid.test(organizationId) || match[2] === undefined) return
  const params = new URLSearchParams(match[2])
  const address = params.get('server')
  if (params.size !== 1 || address === null || /[\x00-\x20\x7f]/.test(address)) return
  const server = teamServiceOrigin(address)
  return server ? { kind: 'organization', organizationId, server } : undefined
}

export function organizationDeepLinkAllowed(link: OrganizationDeepLink, organizations: readonly Pick<Organization, 'id' | 'brand'>[], service?: string): boolean {
  const server = service === undefined ? undefined : teamServiceOrigin(service) ?? null
  return server === link.server && organizations.some(org => org.id === link.organizationId && (link.slug === undefined || link.slug === org.brand?.slug))
}

type ScopedResource = 'task' | 'iteration' | 'epic' | 'conversation'
type ScopedLink = TaskDeepLink | IterationDeepLink | EpicDeepLink | ConversationDeepLink

function formatScopedLink(kind: ScopedResource, id: string, organizationId: string, commentId?: string): string {
  const query = new URLSearchParams({ organization: organizationId })
  if (commentId !== undefined) query.set('comment', commentId)
  return `crewmesh://${kind}/${encodeURIComponent(id)}?${query}`
}

function parseScopedLink(value: string): ScopedLink | undefined {
  let url: URL
  try { url = new URL(value) } catch { return }
  if (url.protocol !== 'crewmesh:' || url.username || url.password || url.port || url.hash) return

  const { hostname, searchParams } = url
  const [organization, ...duplicates] = searchParams.getAll('organization')
  if (!organization || duplicates.length || !isOrganizationId(organization)) return
  for (const key of searchParams.keys()) {
    if (key !== 'organization' && !(hostname === 'task' && key === 'comment')) return
  }

  const organizationId = organization.toLowerCase()
  const id = url.pathname.slice(1)
  if (hostname === 'conversation') {
    if (/^[A-Za-z0-9_-]{1,128}$/.test(id)) return { conversationId: id, organizationId }
    return
  }
  if (!uuid.test(id)) return
  switch (hostname) {
    case 'iteration': return { iterationId: id.toLowerCase(), organizationId }
    case 'epic': return { epicId: id.toLowerCase(), organizationId }
    case 'task': {
      const [comment, ...extra] = searchParams.getAll('comment')
      if (extra.length || (comment !== undefined && !uuid.test(comment))) return
      const task = { taskId: id.toLowerCase(), organizationId }
      return comment ? { ...task, commentId: comment.toLowerCase() } : task
    }
  }
}

export function formatTaskDeepLink({ taskId, organizationId, commentId }: TaskDeepLink): string {
  return formatScopedLink('task', taskId, organizationId, commentId)
}

export function parseTaskDeepLink(value: string): TaskDeepLink | undefined {
  const link = parseScopedLink(value)
  return link && 'taskId' in link ? link : undefined
}

export function formatIterationDeepLink({ iterationId, organizationId }: IterationDeepLink): string {
  return formatScopedLink('iteration', iterationId, organizationId)
}

export function parseIterationDeepLink(value: string): IterationDeepLink | undefined {
  const link = parseScopedLink(value)
  return link && 'iterationId' in link ? link : undefined
}

export function formatEpicDeepLink({ epicId, organizationId }: EpicDeepLink): string {
  return formatScopedLink('epic', epicId, organizationId)
}

export function parseEpicDeepLink(value: string): EpicDeepLink | undefined {
  const link = parseScopedLink(value)
  return link && 'epicId' in link ? link : undefined
}

export function formatConversationDeepLink({ conversationId, organizationId }: ConversationDeepLink): string {
  return formatScopedLink('conversation', conversationId, organizationId)
}

export function parseConversationDeepLink(value: string): ConversationDeepLink | undefined {
  const link = parseScopedLink(value)
  return link && 'conversationId' in link ? link : undefined
}

export function formatDocumentDeepLink({ documentId, organizationId }: DocumentDeepLink & { organizationId: string }): string {
  if (typeof documentId !== 'string' || typeof organizationId !== 'string' || !uuid.test(documentId) ||
      (!uuid.test(organizationId) && organizationId.toLowerCase() !== localOrganizationId)) throw new Error('Invalid document link')
  return `crewmesh://document/${organizationId.toLowerCase()}/${documentId.toLowerCase()}`
}

export function parseDocumentDeepLink(value: string): DocumentDeepLink | undefined {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) return
  const match = /^crewmesh:\/\/document\/([a-zA-Z0-9-]+)(?:\/([a-zA-Z0-9-]+))?$/.exec(value)
  if (!match) return
  if (!match[2]) return uuid.test(match[1]) ? { documentId: match[1].toLowerCase() } : undefined
  const organizationId = match[1].toLowerCase(), documentId = match[2].toLowerCase()
  if (!isOrganizationId(organizationId) || !uuid.test(documentId)) return
  return { organizationId, documentId }
}

export function parseWorkspaceDeepLink(value: string): WorkspaceDeepLink | undefined {
  return parseOrganizationDeepLink(value) ?? parseDocumentDeepLink(value) ?? parseScopedLink(value)
}

export function taskReferenceMarker(requestId: string): string {
  if (typeof requestId !== 'string' || !uuid.test(requestId) || requestId !== requestId.toLowerCase()) {
    throw new Error('请求编号无效。')
  }
  return `CrewMeshTaskReference${requestId.replaceAll('-', '')}`
}

