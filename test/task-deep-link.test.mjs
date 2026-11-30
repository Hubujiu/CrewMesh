import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatConversationDeepLink, formatIterationDeepLink, formatTaskDeepLink, parseTaskDeepLink, parseWorkspaceDeepLink } from '../out/team-server/shared/task-deep-link.js'

test('task deep links accept only the expected scheme, UUIDs and organization', () => {
  const task = '4c852631-861e-4bce-8240-25fdb85ddf01'
  const org = '7c852631-861e-4bce-8240-25fdb85ddf02'
  assert.deepEqual(parseTaskDeepLink(`crewmesh://task/${task}?organization=${org}`), { taskId: task, organizationId: org })
  assert.deepEqual(parseTaskDeepLink(`crewmesh://task/${task}?organization=device-team`), { taskId: task, organizationId: 'device-team' })
  for (const link of [`https://task/${task}?organization=${org}`, `crewmesh://task/not-uuid?organization=${org}`, `crewmesh://task/${task}`, `crewmesh://task/${task}?organization=${org}&organization=${org}`, `crewmesh://task/${task}?organization=${org}#fragment`, `crewmesh://other/${task}?organization=${org}`]) assert.equal(parseTaskDeepLink(link), undefined)
})

test('workspace links preserve iteration and task destinations with strict organization scope', () => {
  const iterationId = '4c852631-861e-4bce-8240-25fdb85ddf01'
  const organizationId = '7c852631-861e-4bce-8240-25fdb85ddf02'
  const iteration = { iterationId, organizationId }
  const task = { taskId: iterationId, organizationId }
  const link = formatIterationDeepLink(iteration)
  assert.deepEqual(parseWorkspaceDeepLink(link), iteration)
  assert.deepEqual(parseWorkspaceDeepLink(formatTaskDeepLink(task)), task)
  assert.deepEqual(parseWorkspaceDeepLink(formatIterationDeepLink({ iterationId, organizationId: 'device-team' })), { iterationId, organizationId: 'device-team' })
  for (const invalid of [`${link}&organization=${organizationId}`, `${link}&comment=${iterationId}`, `${link}#day`, link.replace('://iteration/', '://sample@iteration/'), link.replace(iterationId, 'other')]) {
    assert.equal(parseWorkspaceDeepLink(invalid), undefined)
  }
})

test('task comment links preserve the organization and admit exactly one UUID anchor', () => {
  const target = {
    taskId: '4c852631-861e-4bce-8240-25fdb85ddf01',
    organizationId: 'device-team',
    commentId: '7c852631-861e-4bce-8240-25fdb85ddf02',
  }
  const link = formatTaskDeepLink(target)
  assert.deepEqual(parseTaskDeepLink(link), target)
  assert.equal(parseTaskDeepLink(`${link}&comment=${target.commentId}`), undefined)
  assert.equal(parseTaskDeepLink(link.replace(target.commentId, 'unknown')), undefined)
  assert.equal(parseTaskDeepLink(`${link}&unknown=1`), undefined)
})

test('conversation links preserve their organization and reject ambiguous targets', () => {
  const target = { conversationId: 'fixture_conversation-42', organizationId: 'device-team' }
  const link = formatConversationDeepLink(target)
  assert.deepEqual(parseWorkspaceDeepLink(link), target)
  assert.equal(parseWorkspaceDeepLink(`${link}&organization=device-team`), undefined)
  assert.equal(parseWorkspaceDeepLink(`${link}&remote=true`), undefined)
  assert.equal(parseWorkspaceDeepLink(link.replace(target.conversationId, 'unsafe%2Fpath')), undefined)
})

test('scoped resources share the organization query but only a task accepts a comment', () => {
  const id = '4C852631-861E-4BCE-8240-25FDB85DDF01'
  const org = '7C852631-861E-4BCE-8240-25FDB85DDF02'
  for (const kind of ['task', 'iteration', 'epic', 'conversation']) {
    const base = `crewmesh://${kind}/${id}?organization=${org}`
    const expected = { [kind + 'Id']: kind === 'conversation' ? id : id.toLowerCase(), organizationId: org.toLowerCase() }
    assert.deepEqual(parseWorkspaceDeepLink(base), expected)
    assert.equal(parseWorkspaceDeepLink(base + '&organization=' + org), undefined)
    assert.equal(parseWorkspaceDeepLink(base + '&extra=1'), undefined)
    const commented = parseWorkspaceDeepLink(base + '&comment=' + id)
    assert.deepEqual(commented, kind === 'task' ? { ...expected, commentId: id.toLowerCase() } : undefined)
    if (kind !== 'task') assert.equal(parseTaskDeepLink(base), undefined)
  }
})
