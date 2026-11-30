import test from 'node:test'
import assert from 'node:assert/strict'
import { formatEpicDeepLink, parseEpicDeepLink, parseWorkspaceDeepLink } from '../out/team-server/shared/task-deep-link.js'
test('epic deep links preserve organization and reject malformed targets', () => {
 const epicId = '12345678-1234-4234-8234-123456789abc', organizationId = '87654321-4321-4321-8321-cba987654321'
 const value = formatEpicDeepLink({ epicId, organizationId })
 assert.deepEqual(parseEpicDeepLink(value), { epicId, organizationId }); assert.deepEqual(parseWorkspaceDeepLink(value), { epicId, organizationId })
 assert.deepEqual(parseEpicDeepLink(formatEpicDeepLink({ epicId, organizationId: 'device-team' })), { epicId, organizationId: 'device-team' })
 for (const bad of [`${value}&organization=${organizationId}`, `${value}&extra=1`, `${value}#fragment`, 'crewmesh://epic/not-a-uuid?organization=device-team', `crewmesh://user@epic/${epicId}?organization=device-team`]) assert.equal(parseEpicDeepLink(bad), undefined)
})
