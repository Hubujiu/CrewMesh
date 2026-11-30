import { teamServiceOrigin } from './workspace-access.js'

export interface InvitationLink {
  inviteCode: string
  server?: string
}

const codePattern = /^[A-Za-z0-9_-]{32}$/
const maxLinkLength = 2048
const whitespaceOrControl = /[\x00-\x20\x7f]/

// This is a target constraint only: parsing a link never connects to a server.
function canonicalServer(value: string): string | undefined {
  return whitespaceOrControl.test(value) ? undefined : teamServiceOrigin(value)
}

export function formatInvitationLink(value: InvitationLink): string {
  if (typeof value?.inviteCode !== 'string' || value.inviteCode.length !== 32 || !codePattern.test(value.inviteCode)) throw new Error('Invalid invitation code')
  const server = value.server === undefined ? undefined : canonicalServer(value.server)
  if (value.server !== undefined && !server) throw new Error('Invalid invitation server')
  const query = server ? `?${new URLSearchParams({ server })}` : ''
  const link = `crewmesh://invite/${value.inviteCode}${query}`
  if (link.length > maxLinkLength) throw new Error('Invitation link is too long')
  return link
}

export function parseInvitationLink(value: string): InvitationLink | undefined {
  if (typeof value !== 'string' || value.length > maxLinkLength || whitespaceOrControl.test(value) || /%(?![0-9a-fA-F]{2})/.test(value)) return
  const match = /^crewmesh:\/\/invite\/([A-Za-z0-9_-]{32})(?:\?([^#]*))?$/.exec(value)
  if (!match) return
  if (match[2] === undefined) return { inviteCode: match[1] }
  const params = new URLSearchParams(match[2])
  const entries = [...params.entries()]
  if (entries.length !== 1 || entries[0][0] !== 'server') return
  const server = canonicalServer(entries[0][1])
  return server ? { inviteCode: match[1], server } : undefined
}
