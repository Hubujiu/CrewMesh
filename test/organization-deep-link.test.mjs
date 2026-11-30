import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatOrganizationDeepLink, organizationDeepLinkAllowed, parseWorkspaceDeepLink } from '../out/team-server/shared/task-deep-link.js'
test('organization links strictly bind the local device or team service', () => {
  const id = '7c852631-861e-4bce-8240-25fdb85ddf02'
  const remote = { kind: 'organization', organizationId: id, server: 'https://team.example' }
  const link = formatOrganizationDeepLink(remote)
  assert.deepEqual(parseWorkspaceDeepLink(link), remote)
  assert.deepEqual(parseWorkspaceDeepLink(formatOrganizationDeepLink({kind:'organization',organizationId:'device-team'})), {kind:'organization',organizationId:'device-team'})
  for (const invalid of [`crewmesh://organization/${id}`, `${link}&server=https%3A%2F%2Fevil.example`, `${link}#x`, link.replace('team.example','user%40team.example'), `crewmesh://organization/device-team?server=https%3A%2F%2Fteam.example`, link.replace('https%3A%2F%2F','http%3A%2F%2F'), `${link}%ZZ`]) assert.equal(parseWorkspaceDeepLink(invalid), undefined)
  const local = { kind: 'organization', organizationId: id }
  assert.equal(formatOrganizationDeepLink(local), `crewmesh://organization/local/${id}`)
  assert.deepEqual(parseWorkspaceDeepLink(formatOrganizationDeepLink(local)), local)
  assert.equal(parseWorkspaceDeepLink(`crewmesh://organization/local/${id}?server=https%3A%2F%2Fteam.example`), undefined)
})

test('organization addresses round trip with an immutable target and reject ambiguous or unsafe input', () => {
  const organizationId = '7c852631-861e-4bce-8240-25fdb85ddf02'
  const alias = { kind: 'organization', organizationId, slug: 'studio-tools', server: 'https://team.example' }
  const remoteLink = formatOrganizationDeepLink(alias)
  assert.deepEqual(parseWorkspaceDeepLink(remoteLink), alias)
  const local = { kind: 'organization', organizationId, slug: 'studio-tools' }
  assert.deepEqual(parseWorkspaceDeepLink(formatOrganizationDeepLink(local)), local)
  const device = { ...local, organizationId: 'device-team' }
  assert.deepEqual(parseWorkspaceDeepLink(formatOrganizationDeepLink(device)), device)
  for (const invalid of [
    `${remoteLink}&id=${organizationId}`, `${remoteLink}&server=https%3A%2F%2Fteam.example`, `${remoteLink}&scope=local`, `${remoteLink}#extra`,
    remoteLink.replace('studio-tools', 'Studio-tools'), remoteLink.replace('studio-tools', 'admin'), remoteLink.replace('studio-tools', 'studio%2Ftools'),
    remoteLink.replace(organizationId, 'device-team'), remoteLink.replace(organizationId, 'not-an-id'), remoteLink.replace('team.example', 'user%40team.example'),
  ]) assert.equal(parseWorkspaceDeepLink(invalid), undefined, invalid)
  assert.throws(() => formatOrganizationDeepLink({ ...alias, slug: 'Studio-tools' }))
  assert.throws(() => formatOrganizationDeepLink({ ...device, server: 'https://team.example' }))
})

test('organization address opens only for current membership, scope and alias revision', () => {
  const organizationId = '7c852631-861e-4bce-8240-25fdb85ddf02'
  const otherId = 'bc403720-7827-4668-8d30-a9f6647ffaaa'
  const server = 'https://team.example'
  const alias = { kind: 'organization', organizationId, slug: 'studio-tools', server }
  const brand = { icon: 'rocket', color: 'purple', slug: alias.slug, revision: 1 }
  const previous = [{ id: organizationId, brand }]
  assert.equal(organizationDeepLinkAllowed(alias, previous, `${server}/`), true)
  assert.equal(organizationDeepLinkAllowed(alias, previous, 'https://different.example'), false)
  assert.equal(organizationDeepLinkAllowed(alias, previous), false)
  assert.equal(organizationDeepLinkAllowed(alias, [], server), false)
  const current = [{ id: organizationId, brand: { ...brand, slug: 'studio-renamed', revision: 2 } }, { id: otherId, brand }]
  assert.equal(organizationDeepLinkAllowed(alias, current, server), false)
  assert.equal(organizationDeepLinkAllowed({ ...alias, slug: 'studio-renamed' }, current, server), true)
  assert.equal(organizationDeepLinkAllowed({ kind: 'organization', organizationId, server }, current, server), true)
  assert.equal(organizationDeepLinkAllowed({ kind: 'organization', organizationId }, current), true)
  assert.equal(organizationDeepLinkAllowed({ kind: 'organization', organizationId }, current, 'http://unsafe.example'), false)
})
