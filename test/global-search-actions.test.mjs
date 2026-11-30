import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, watch: null, ws: false } })
after(() => vite.close())
const { searchCommandSpaces, searchIterationTarget, resolveGlobalSearchLink } = await vite.ssrLoadModule('/src/renderer/src/global-search-actions.ts')
const { formatTaskDeepLink, formatEpicDeepLink, formatDocumentDeepLink } = await vite.ssrLoadModule('/src/shared/task-deep-link.ts')

const snapshot = {
  workspace: {
    spaces: [
      { id: 'writable', role: 'member' },
      { id: 'restricted-project', role: 'admin' },
      { id: 'guest', role: 'guest' },
      { id: 'archived', role: 'admin', archived: true },
      { id: 'unjoined' },
    ],
    project: {
      configs: [{ spaceId: 'restricted-project', iterationEnabled: false, epicsEnabled: false }],
      iterations: [
        { id: 'active', status: 'active', spaceId: 'writable' },
        { id: 'unscheduled', status: 'planned', startDate: '', endDate: '', spaceId: 'writable' },
        { id: 'later', status: 'planned', startDate: '2026-12-08', endDate: '2026-12-21', spaceId: 'writable' },
        { id: 'near', status: 'planned', startDate: '2026-12-01', endDate: '2026-12-07', spaceId: 'writable' },
        { id: 'other', status: 'planned', startDate: '2026-11-23', endDate: '2026-12-06', spaceId: 'guest' },
        { id: 'only-unscheduled', status: 'planned', startDate: '', endDate: '', spaceId: 'restricted-project' },
      ],
    },
  },
}

test('search commands respect role, archive and space module enablement', () => {
  const ids = command => searchCommandSpaces(snapshot, command).map(space => space.id)
  assert.deepEqual(ids('open-space'), ['writable', 'restricted-project', 'guest'])
  assert.deepEqual(ids('create-task'), ['writable', 'restricted-project'])
  assert.deepEqual(ids('create-epic'), ['writable'])
  assert.deepEqual(ids('open-current-iteration'), ['writable', 'guest'])
})

test('iteration commands open the selected space and distinguish current, upcoming and archive', () => {
  assert.deepEqual(searchIterationTarget(snapshot, 'writable', 'open-current-iteration'), { iterationStatus: 'active', iterationId: 'active' })
  assert.deepEqual(searchIterationTarget(snapshot, 'writable', 'open-upcoming-iteration'), { iterationStatus: 'planned', iterationId: 'near' })
  assert.deepEqual(searchIterationTarget(snapshot, 'restricted-project', 'open-upcoming-iteration'), { iterationStatus: 'planned', iterationId: undefined })
  assert.deepEqual(searchIterationTarget(snapshot, 'guest', 'open-current-iteration'), { iterationStatus: 'active', iterationId: undefined })
  assert.deepEqual(searchIterationTarget(snapshot, 'writable', 'open-iteration-archive'), { iterationStatus: 'completed' })
})

test('search accepts supported workspace and legacy addresses while preserving the precise target', () => {
  const organizationId = '9e9b1892-7294-4c62-aecb-854ad2089700'
  const taskId = 'c77222b1-1179-4fd2-a1db-fbda70909746'
  const commentId = '82285dd0-5bf0-4735-9eae-20a31092b677'
  const epicId = 'c86e7650-51aa-419a-a91b-2c90741faa10'
  assert.deepEqual(resolveGlobalSearchLink(formatTaskDeepLink({ organizationId, taskId, commentId })).target, { organizationId, taskId, commentId })
  assert.equal(resolveGlobalSearchLink(formatEpicDeepLink({ organizationId, epicId })).target.epicId, epicId)
  assert.deepEqual(resolveGlobalSearchLink('crewmesh://document/local_doc'), { kind: 'document', id: 'local_doc', title: '打开文档链接' })
  const documentId = 'd8cbf4aa-d719-4d77-be27-1576fbdd0025'
  const document = formatDocumentDeepLink({ organizationId, documentId })
  assert.deepEqual(resolveGlobalSearchLink(document), { kind: 'workspace', title: '打开文档链接', target: { organizationId, documentId } })
  assert.deepEqual(resolveGlobalSearchLink(`crewmesh://document/${documentId}`).target, { documentId })
  assert.equal(resolveGlobalSearchLink(`${document}/`), undefined)
  assert.equal(resolveGlobalSearchLink(`crewmesh://document/${documentId}/`), undefined)
  assert.equal(resolveGlobalSearchLink('file:///example.txt'), undefined)
  assert.equal(resolveGlobalSearchLink('crewmesh://task/local_doc/extra'), undefined)
})
