import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDocumentDeepLink, parseDocumentDeepLink, parseWorkspaceDeepLink } from '../out/team-server/shared/task-deep-link.js'

const organizationId = '018fa123-4567-489a-bcde-0123456789ab'
const documentId = '018fa123-4567-489a-bcde-0123456789cd'

test('document links round trip with an explicit organization; legacy links remain unscoped', () => {
  const link = formatDocumentDeepLink({ organizationId, documentId })
  assert.equal(link, `crewmesh://document/${organizationId}/${documentId}`)
  assert.deepEqual(parseWorkspaceDeepLink(link.toUpperCase().replace('CREWMESH://DOCUMENT/', 'crewmesh://document/')), { organizationId, documentId })
  assert.deepEqual(parseDocumentDeepLink(`crewmesh://document/${documentId}`), { documentId })
  const local = formatDocumentDeepLink({ organizationId: 'device-team', documentId })
  assert.deepEqual(parseWorkspaceDeepLink(local), { organizationId: 'device-team', documentId })
})

test('document links reject unscoped generation, ambiguous paths and escaped input', () => {
  assert.throws(() => formatDocumentDeepLink({ documentId }))
  assert.throws(() => formatDocumentDeepLink({ organizationId: 'other', documentId }))
  for (const value of [
    `crewmesh://document/${documentId}/`, `crewmesh://document/${organizationId}/${documentId}?x=1`,
    `crewmesh://document/${organizationId}/${documentId}#x`, `crewmesh://document/${organizationId}%2f${documentId}`,
    `crewmesh://document/${organizationId}/../${documentId}`, `crewmesh://document/${organizationId}//${documentId}`,
    `crewmesh://document/${organizationId}/${documentId}/extra`, `crewmesh://document@evil/${documentId}`,
    `crewmesh://document/${documentId}?`, `crewmesh://document/${documentId}%00`,
    `crewmesh://document/${documentId}\n`, `crewmesh://document/${organizationId}/${documentId}\r\n`,
  ]) assert.equal(parseWorkspaceDeepLink(value), undefined, value)
})
