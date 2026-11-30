import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseCsv } from '../out/team-server/shared/csv.js'
import { exportTaskCsv, exportTaskFile, transferAdapters } from '../out/team-server/shared/transfer.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { defaultProjectConfig, defaultTaskDisplay, isClosedTaskStatusGroup, isIterationEnabled, isTriageEnabled, matchesTaskField, taskStatusLabel } from '../out/team-server/shared/project.js'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-doc-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'workspace.json')
  const store = new TeamStore(file, 'Fixture user')
  const owner = await store.registerFixtureOwner()
  const { organizationId, spaces: [space] } = store.snapshot(owner.token, null)
  const command = (input, user = owner) => store.command(user.token, organizationId, input)
  const view = (user = owner) => store.snapshot(user.token, organizationId)
  async function addMember(role, spaces = []) {
    const user = await store.authenticate({
      type: 'register', name: 'Guest', email: `${role}@example.test`, password: 'test-fixture-password',
    })
    const { code } = command({ type: 'organization.invite', role, spaces })
    store.command(user.token, null, { type: 'organization.join', code })
    return user
  }
  return { store, owner, file, space, command, organizationId, view, addMember }
}

test('legacy default task status labels follow the display language and preserve custom names', () => {
  const current = defaultProjectConfig('old', 'zh-CN').statuses.find(status => status.id === 'todo')
  const english = defaultProjectConfig('old', 'en').statuses.find(status => status.id === 'todo')
  assert.equal(current.translations, undefined)
  assert.equal(taskStatusLabel(current, 'en'), 'To do')
  assert.equal(taskStatusLabel(current, 'zh-CN'), '待开始')
  assert.equal(taskStatusLabel({ ...english, translations: undefined }, 'zh-CN'), '待开始')
  assert.equal(taskStatusLabel({ ...current, translations: { en: 'Scheduled work' } }, 'en'), 'Scheduled work')
  assert.equal(taskStatusLabel({ ...current, name: '准备发布' }, 'en'), '准备发布')
  assert.equal(taskStatusLabel({ ...current, id: 'custom-status' }, 'en'), '待开始')
  assert.equal(taskStatusLabel({ ...current, group: 'backlog' }, 'en'), '待开始')
})

test('product spaces retain organization task defaults and persist the planning tools', async t => {
  const { owner, space, command, view, file, organizationId, addMember } = await fixture(t)
  const member = await addMember('member', [space.id])
  assert.equal(view().supportsSpaceTemplates, true)
  const label = command({ type: 'organization.taskDefaults', command: { type: 'project.label', spaceId: space.id, name: 'Organization label' } }).id
  const fields = { type: 'space.create', name: 'Product roadmap', key: 'PROD', description: '', visibility: 'private' }

  assert.throws(() => command({ ...fields, template: 'invalid' }), /模板不可用/)
  assert.throws(() => command({ ...fields, template: 'product', copyFrom: space.id }), /配置来源/)
  assert.ok(!view().spaces.some(item => item.key === fields.key))
  const product = command({ ...fields, template: 'product' }).id
  const ordinary = command({ ...fields, name: 'Ordinary space', key: 'ORD' }).id
  const reopenedStore = new TeamStore(file, 'Fixture user')
  const reopened = reopenedStore.snapshot(owner.token, organizationId)
  assert.ok(reopened.project.configs.find(item => item.spaceId === product).labels.some(item => item.id === label))
  assert.equal(isTriageEnabled(reopened.project, product), true)
  assert.equal(isIterationEnabled(reopened.project, product), true)
  assert.equal(isTriageEnabled(reopened.project, ordinary), false)
  assert.equal(isIterationEnabled(reopened.project, ordinary), true)
  assert.ok(!view(member).spaces.some(item => item.id === product))
})

test('triage settings persist, enforce admin access and preserve legacy tasks', async t => {
  const { owner, space, command, view, file, organizationId, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  assert.equal(isTriageEnabled(view().project, space.id), false)
  assert.throws(() => command({ type: 'project.triageSettings', spaceId: space.id, enabled: true }, guest))
  const task = command({ type: 'task.create', spaceId: space.id, input: { title: 'Legacy triage', description: '', status: 'triage' } })
  assert.equal(isTriageEnabled(view().project, space.id), true)
  command({ type: 'project.triageSettings', spaceId: space.id, enabled: false })
  assert.equal(isTriageEnabled(view().project, space.id), false)
  assert.ok(view().project.tasks.find(item => item.id === task.id))
  command({ type: 'project.triageSettings', spaceId: space.id, enabled: true })
  const reopened = new TeamStore(file, 'Fixture user')
  assert.equal(isTriageEnabled(reopened.snapshot(owner.token, organizationId).project, space.id), true)
})

test('iteration settings persist and retain existing iterations', async t => {
  const { owner, space, command, view, file, organizationId, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  assert.equal(isIterationEnabled(view().project, space.id), true)
  const iteration = command({ type: 'iteration.save', spaceId: space.id, name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-01-14' })
  assert.throws(() => command({ type: 'project.iterationSettings', spaceId: space.id, enabled: false, durationWeeks: 3 }, guest))
  assert.throws(() => command({ type: 'project.iterationSettings', spaceId: space.id, enabled: false, durationWeeks: 0 }))
  command({ type: 'project.iterationSettings', spaceId: space.id, enabled: false, durationWeeks: 3 })
  assert.ok(view().project.iterations.find(item => item.id === iteration.id))
  const reopened = new TeamStore(file, 'Fixture user')
  const project = reopened.snapshot(owner.token, organizationId).project
  assert.equal(isIterationEnabled(project, space.id), false)
  assert.equal(project.configs.find(item => item.spaceId === space.id).iterationDurationWeeks, 3)
})

test('documents enforce space visibility, stale write checks, folders, task links, and append-only restore', async t => {
  const { owner, file, space, command, organizationId, view, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  const outsider = await addMember('member')
  const personal = command({ type: 'document.create', format: 'text', title: 'Private', content: 'Private text' })
  const root = command({ type: 'document.create', spaceId: space.id, format: 'folder', title: 'Spec', content: '' })
  const sub = command({ type: 'document.create', spaceId: space.id, parentId: root.id, format: 'folder', title: 'Decisions', content: '' })
  const doc = command({ type: 'document.create', spaceId: space.id, parentId: sub.id, format: 'markdown', title: 'Notes', content: '# Original' })
  const { id: taskId } = command({ type: 'task.create', spaceId: space.id, input: { title: 'Implement document library', description: '' } })
  assert.equal(command({ type: 'document.open', id: doc.id }, guest).document.content, '# Original')
  assert.throws(() => command({ type: 'document.save', id: doc.id, revision: 1, title: 'Spec', content: 'X' }, guest))
  assert.throws(() => command({ type: 'document.open', id: personal.id }, guest))
  assert.throws(() => command({ type: 'document.open', id: doc.id }, outsider))
  assert.throws(() => command({ type: 'document.move', id: root.id, parentId: sub.id }))
  assert.throws(() => command({ type: 'document.move', id: personal.id, parentId: sub.id }))
  assert.throws(() => command({ type: 'document.delete', id: root.id }))
  command({ type: 'document.link', id: doc.id, taskId, linked: true })
  assert.deepEqual(view(guest).documents.find(item => item.id === doc.id).taskIds, [taskId])
  assert.equal(view(guest).documents.find(item => item.id === doc.id).canEdit, false)
  assert.equal(view().documents.some(item => 'content' in item), false)
  command({ type: 'document.save', id: doc.id, revision: 1, title: 'Notes v2', content: '# Update' })
  assert.throws(() => command({ type: 'document.save', id: doc.id, revision: 1, title: 'Stale', content: 'No' }), /新版本/)
  const restored = command({ type: 'document.restore', id: doc.id, revision: 2, from: 1 })
  assert.equal(restored.document.revision, 3)
  assert.equal(restored.document.content, '# Original')
  assert.deepEqual(restored.document.history.map(item => item.revision), [3, 2, 1])
  command({ type: 'document.move', id: doc.id })
  const reopened = new TeamStore(file, 'Fixture user')
  assert.equal(reopened.snapshot(owner.token, organizationId).documents.find(item => item.id === doc.id).parentId, undefined)
  assert.equal(reopened.snapshot(owner.token, organizationId).account.id, owner.account.id)
})

test('creating a task from a document is authorized and atomic', async t => {
  const { space, command, view, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  const document = command({ type: 'document.create', spaceId: space.id, format: 'markdown', title: 'Plan', content: 'Details' })
  const personal = command({ type: 'document.create', format: 'text', title: 'Personal', content: '' })
  const folder = command({ type: 'document.create', spaceId: space.id, format: 'folder', title: 'Folder', content: '' })
  const request = { type: 'document.createTask', id: document.id, title: 'Follow up', description: 'Review the plan' }
  assert.throws(() => command(request, guest))
  assert.throws(() => command({ ...request, id: personal.id }))
  assert.throws(() => command({ ...request, id: folder.id }))
  assert.throws(() => command({ ...request, title: '' }))
  assert.equal(view().project?.tasks.length ?? 0, 0)
  assert.deepEqual(view().documents.find(item => item.id === document.id).taskIds, [])
  const result = command(request)
  assert.equal(view().project.tasks.find(item => item.id === result.id).description, 'Review the plan')
  assert.deepEqual(view().documents.find(item => item.id === document.id).taskIds, [result.id])
  assert.deepEqual(view().documents.find(item => item.id === document.id).createdTaskIds, [result.id])
})

test('document task creation preserves the full input and staged files across retried requests', async t => {
  const { command, space, view, store, owner, organizationId, file, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  const source = command({ type: 'document.create', spaceId: space.id, format: 'markdown', title: 'Source', content: 'Review notes' }).id
  const label = command({ type: 'project.label', spaceId: space.id, name: 'Document work' }).id
  const draftId = randomUUID()
  const attachment = await store.uploadTaskAttachment(owner.token, organizationId, { kind: 'draft', spaceId: space.id, draftId }, 'review.txt', Buffer.from('Review notes'))
  const request = { type: 'document.createTask', id: source, spaceId: space.id, requestId: randomUUID(),
    input: { title: 'Review the source', description: 'Save the findings', priority: 'high', labels: [label], dueDate: '2027-02-02', assignee: { kind: 'member', id: owner.account.id } },
    attachmentDraft: { draftId, ids: [attachment.id] } }
  assert.throws(() => command(request, guest))
  assert.throws(() => command({ ...request, spaceId: 'another-space' }))
  assert.throws(() => command({ ...request, input: { ...request.input, title: '' } }))
  assert.deepEqual(view().documents.find(item => item.id === source).taskIds, [])
  assert.equal(view().project.tasks.length, 0)
  const { id } = command(request)
  const reopened = new TeamStore(file, 'Fixture user')
  const restoredToken = owner.token
  assert.equal(reopened.command(restoredToken, organizationId, request).id, id)
  assert.throws(() => reopened.command(restoredToken, organizationId, { ...request, input: { ...request.input, title: 'Changed request' } }), /已用于其他操作/)
  const snapshot = reopened.snapshot(restoredToken, organizationId)
  const task = snapshot.project.tasks[0]
  for (const key of ['title', 'description', 'priority', 'labels', 'dueDate', 'assignee']) assert.deepEqual(task[key], request.input[key])
  assert.deepEqual(task.attachments.map(item => item.id), [attachment.id])
  assert.deepEqual(snapshot.documents.find(item => item.id === source).createdTaskIds, [id])
  reopened.command(restoredToken, organizationId, { type: 'document.link', id: source, taskId: id, linked: false })
  assert.equal(reopened.snapshot(restoredToken, organizationId).documents.find(item => item.id === source).createdTaskIds, undefined)
})

test('document Agent drafts preserve the source through review and auto-create and reject a deleted source', async t => {
  const { command, space, view, store, owner, organizationId } = await fixture(t)
  const source = command({ type: 'document.create', spaceId: space.id, format: 'markdown', title: 'Source', content: 'Review notes' }).id
  const personal = command({ type: 'document.create', format: 'text', title: 'Personal', content: '' }).id
  const begin = (autoCreate, sourceDocumentId = source) => store.beginTurn(owner.token, organizationId, { conversationId: null, attachments: [], prompt: 'Review the source', taskDraft: { spaceId: space.id, attributes: { priority: 'high' }, autoCreate, sourceDocumentId } })
  const finish = ticket => store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: '{"title":"Proposed","description":"Details"}' })
  assert.throws(() => begin(false, personal))
  const first = begin(false)
  assert.equal(first.chat.taskDraft.sourceDocumentId, source)
  finish(first)
  const review = { type: 'chat.createTaskFromDraft', id: first.chat.id, turnId: first.chat.taskDraft.turnId, input: { title: 'Reviewed', description: 'Details', priority: 'high' } }
  const reviewed = command(review).id
  assert.equal(command(review).id, reviewed)
  finish(begin(true))
  const automatic = view().project.tasks.find(task => task.title === 'Proposed')
  assert.equal(automatic.priority, 'high')
  assert.deepEqual(view().documents.find(item => item.id === source).createdTaskIds, [reviewed, automatic.id])
  const removed = begin(true)
  command({ type: 'document.delete', id: source })
  finish(removed)
  assert.equal(view().project.tasks.length, 2)
  const failedDraft = view().conversations.find(chat => chat.id === removed.chat.id).taskDraft
  assert.match(failedDraft.failure, /自动创建失败/)
  assert.throws(() => command({ ...review, id: removed.chat.id, turnId: failedDraft.turnId }))
})

test('Jira CSV handles localized headers, quotes, status mapping and prioritized duplicates transactionally', async t => {
  const { space, command, view } = await fixture(t)
  const jira = transferAdapters.find(adapter => adapter.id === 'jira')
  const csv = '\uFEFF摘要,Issue key,描述,状态,优先级\r\n"多行题目",DEMO-7,"第一行，带逗号\n第二行 ""内容""",In Progress,High\r\n'
  const preview = jira.parse(csv)
  assert.deepEqual(preview.errors, [])
  assert.deepEqual(preview.items[0], { title: '多行题目', description: '第一行，带逗号\n第二行 "内容"', status: 'doing', priority: 'high', external: { provider: 'jira', id: 'DEMO-7' } })
  assert.throws(() => parseCsv('Summary\n"Unclosed'), /引号/)
  assert.deepEqual(jira.parse('Summary,Issue key\n,DEMO-7').items, [])
  const request = { type: 'task.import', spaceId: space.id, items: preview.items }
  assert.deepEqual(command(request), { imported: 1, skipped: 0 })
  assert.deepEqual(command(request), { imported: 0, skipped: 1 })
  assert.throws(() => command({ ...request, items: [{ ...preview.items[0], external: { provider: 'jira', id: 'DEMO-9' } }, { title: '', description: '' }] }))
  const task = view().project.tasks[0]
  assert.equal(view().project.tasks.length, 1)
  const native = transferAdapters.find(adapter => adapter.id === 'native').parse(exportTaskFile([task]))
  assert.equal(native.items[0].external.id, 'DEMO-7')
  assert.equal(native.items[0].priority, 'high')
  assert.equal(jira.parse(exportTaskCsv([task])).items[0].description, task.description)
  assert.equal(parseCsv(exportTaskCsv([{ ...task, title: '=2+2' }]))[1][1], "'=2+2")
})

test('space copy preserves task configuration and inbox state stays user-scoped across reloads', async t => {
  const { owner, command, organizationId, view, file, space, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  const { id: statusId } = command({ type: 'project.status', spaceId: space.id, name: 'Finishing', group: 'doing' })
  command({ type: 'task.create', spaceId: space.id, input: { title: 'Existing work', description: '', status: statusId } })
  const copy = command({ type: 'space.create', name: 'Copy', key: 'COPY', description: '', visibility: 'private', copyFrom: space.id })
  assert.equal(view().project.configs.find(config => config.spaceId === copy.id).statuses.find(status => status.id === statusId).name, 'Finishing')
  assert.equal(view().project.tasks.filter(task => task.spaceId === copy.id).length, 0)
  assert.throws(() => command({ type: 'space.create', name: 'Forbidden', key: 'BAD', description: '', visibility: 'public', copyFrom: space.id }, guest))
  command({ type: 'inbox.set', ids: ['assignment:item'], state: 'cleared' })
  assert.equal(view().inbox[0].state, 'cleared')
  assert.deepEqual(view(guest).inbox, [])
  const reopened = new TeamStore(file, 'Fixture user')
  assert.equal(reopened.snapshot(owner.token, organizationId).inbox[0].id, 'assignment:item')
  command({ type: 'inbox.set', ids: ['assignment:item'], state: 'active' })
  assert.deepEqual(view().inbox, [])
})

test('organization task defaults are writable by administrators and copied only to new spaces', async t => {
  const { command, view, space, addMember } = await fixture(t)
  const member = await addMember('member', [space.id])
  const update = { type: 'organization.taskDefaults', command: { type: 'project.label', spaceId: space.id, name: 'Launch' } }
  assert.throws(() => command(update, member))
  const { id } = command(update)
  assert.equal(view().organizationTaskDefaults.labels.find(label => label.id === id).name, 'Launch')
  assert.equal(view().project.configs.some(config => config.spaceId === space.id && config.labels.some(label => label.id === id)), false)
  const fresh = command({ type: 'space.create', name: 'Use defaults', description: '', key: 'NEW', visibility: 'private' })
  const copied = command({ type: 'space.create', name: 'From old space', description: '', key: 'COPY', visibility: 'private', copyFrom: space.id })
  assert.ok(view().project.configs.find(config => config.spaceId === fresh.id).labels.some(label => label.id === id))
  assert.equal(view().project.configs.some(config => config.spaceId === copied.id && config.labels.some(label => label.id === id)), false)
  command({ ...update, command: { ...update.command, id, name: 'Future launch' } })
  assert.equal(view().project.configs.find(config => config.spaceId === fresh.id).labels.find(label => label.id === id).name, 'Launch')
})

test('task status translations, descriptions and colors persist without changing stable task values', async t => {
  const { owner, command, view, space, addMember, file, organizationId, store } = await fixture(t)
  assert.equal(view().supportsTaskStatusDetails, true)
  const member = await addMember('member', [space.id])
  const definition = { type: 'project.status', spaceId: space.id, name: 'Review', group: 'doing', translations: { en: ' Peer review ', 'zh-CN': '同伴审阅' }, description: ' Awaiting review ', color: '#4CB782' }
  assert.throws(() => command({ type: 'organization.taskDefaults', command: definition }, member))
  assert.throws(() => command(definition, member))
  for (const patch of [{ translations: { ja: 'invalid' } }, { translations: { en: 'x'.repeat(81) } }, { translations: { en: 123 } }, { description: 'x'.repeat(1001) }, { color: 'orange' }]) {
    assert.throws(() => command({ ...definition, ...patch }))
  }
  const addDefault = command({ type: 'organization.taskDefaults', command: definition })
  const fresh = command({ type: 'space.create', name: 'Localized', key: 'I18N', description: '', visibility: 'private' })
  const statusIn = (spaceId, id) => view().project.configs.find(config => config.spaceId === spaceId)?.statuses.find(status => status.id === id)
  const inherited = statusIn(fresh.id, addDefault.id)
  assert.equal(taskStatusLabel(inherited, 'en'), 'Peer review')
  assert.equal(taskStatusLabel(inherited, 'zh-CN'), '同伴审阅')
  assert.equal(inherited.description, 'Awaiting review')
  assert.equal(inherited.color, '#4cb782')
  assert.equal(statusIn(space.id, addDefault.id), undefined)

  const { id } = command(definition)
  command({ type: 'project.status', spaceId: space.id, id, name: 'Canonical review', group: 'doing' })
  const status = statusIn(space.id, id)
  assert.equal(status.name, 'Canonical review')
  assert.equal(taskStatusLabel(status, 'en'), 'Peer review')
  assert.equal(status.color, '#4cb782')
  const token = command({ type: 'personalToken.create', name: 'CLI fixture', days: 1, writeSpaceId: space.id }).personalToken
  const request = { organizationId, spaceId: space.id, title: 'CLI status identity' }
  assert.equal(store.createPersonalTask(token, { ...request, status: status.name }).task.status, id)
  assert.throws(() => store.createPersonalTask(token, { ...request, status: 'Peer review' }), /未找到/)

  const copy = command({ type: 'space.create', name: 'Copy translations', key: 'I18C', description: '', visibility: 'private', copyFrom: space.id })
  command({ type: 'project.status', spaceId: copy.id, id, name: 'Canonical review', group: 'doing', translations: { en: '' }, description: '', color: '' })
  const copied = statusIn(copy.id, id)
  assert.equal(taskStatusLabel(copied, 'en'), 'Canonical review')
  assert.equal(copied.description, undefined)
  assert.equal(copied.color, undefined)
  assert.equal(taskStatusLabel(statusIn(space.id, id), 'en'), 'Peer review')
  const reopened = new TeamStore(file, 'Fixture user')
  assert.deepEqual(reopened.snapshot(owner.token, organizationId).project.configs.find(config => config.spaceId === space.id).statuses.find(item => item.id === id), status)
})

test('duplicate is a closed custom status group with no new default status', async t => {
  const { command, view, space } = await fixture(t)
  assert.ok(!view().project.configs.find(config => config.spaceId === space.id)?.statuses.some(status => status.group === 'duplicate'))
  const { id } = command({ type: 'project.status', spaceId: space.id, name: 'Same request', group: 'duplicate' })
  const task = command({ type: 'task.create', spaceId: space.id, input: { title: 'An overlapping report', description: '', status: id } })
  const configured = view().project.configs.find(config => config.spaceId === space.id).statuses.find(status => status.id === id)
  assert.equal(configured.group, 'duplicate')
  assert.equal(isClosedTaskStatusGroup(configured.group), true)
  assert.equal(view().project.tasks.find(item => item.id === task.id).status, id)
})


test('space estimates validate the active scale and preserve existing estimates across changes', async t => {
  const { owner, command, view, space, file, organizationId, addMember } = await fixture(t)
  const spaceId = space.id
  const guest = await addMember('guest', [spaceId])
  assert.throws(() => command({ type: 'project.estimateSettings', spaceId, scheme: 'linear' }, guest))
  const id = command({ type: 'task.create', spaceId, input: { title: 'Estimate', description: '' } }).id
  const task = () => view().project.tasks.find(item => item.id === id)
  assert.throws(() => command({ type: 'task.update', id, patch: { estimate: 3 } }), /估点/)
  command({ type: 'project.estimateSettings', spaceId, scheme: 'fibonacci' })
  command({ type: 'task.update', id, patch: { estimate: 13 } })
  assert.equal(task().estimate, 13)
  const reopened = new TeamStore(file, 'Fixture user')
  const persisted = reopened.snapshot(owner.token, organizationId).project
  assert.equal(persisted.configs.find(item => item.spaceId === spaceId).estimateScheme, 'fibonacci')
  assert.equal(persisted.tasks.find(item => item.id === id).estimate, 13)
  assert.throws(() => command({ type: 'task.update', id, patch: { estimate: 4 } }), /估点/)
  command({ type: 'project.estimateSettings', spaceId, scheme: 'linear' })
  command({ type: 'task.update', id, patch: { title: 'Still estimated' } })
  assert.equal(task().estimate, 13)
  command({ type: 'project.estimateSettings', spaceId, scheme: 'off' })
  assert.equal(task().estimate, 13)
  command({ type: 'task.update', id, patch: { estimate: null } })
  assert.equal(task().estimate, undefined)
})


test('saved views validate and persist custom field filters', async t => {
  const { owner, command, view, space, file, organizationId } = await fixture(t)
  const spaceId = space.id
  const multi = command({ type: 'project.field', spaceId, name: 'Platforms', kind: 'multiselect', options: ['Web', 'Desktop'] }).id
  const bool = command({ type: 'project.field', spaceId, name: 'Verified', kind: 'boolean' }).id
  const type = command({ type: 'project.type', spaceId, name: 'Delivery', fieldIds: [multi, bool], statusIds: [] }).id
  const taskId = command({ type: 'task.create', spaceId, input: { title: 'Release', description: '', typeId: type, fields: { [multi]: ['Web', 'Desktop'], [bool]: false } } }).id
  const task = view().project.tasks.find(item => item.id === taskId)
  const config = view().project.configs.find(item => item.spaceId === spaceId)
  assert.equal(matchesTaskField(task, config, { id: multi, value: 'Web' }), true)
  assert.equal(matchesTaskField(task, config, { id: multi, value: 'Unknown' }), false)
  assert.equal(matchesTaskField(task, config, { id: bool, value: false }), true)
  assert.equal(matchesTaskField({ ...task, typeId: 'task' }, config, { id: multi, value: 'Web' }), false)
  const save = filters => command({ type: 'taskView.save', spaceId, name: 'Filtered', filters, layout: 'board', collapsedStatuses: [] })
  const saved = save({ typeId: type, field: { id: multi, value: 'Web' } }).id
  assert.throws(() => save({ typeId: 'task', field: { id: multi, value: 'Web' } }), /字段/)
  assert.throws(() => save({ field: { id: multi, value: 'Unknown' } }))
  const reopened = new TeamStore(file, 'Fixture user')
  const persisted = reopened.snapshot(owner.token, organizationId).project.savedViews.find(item => item.id === saved)
  assert.deepEqual(persisted.filters.field, { id: multi, value: 'Web' })
  const unbound = { ...config, types: config.types.map(item => ({ ...item, fieldIds: [] })) }
  assert.equal(matchesTaskField(task, unbound, persisted.filters.field), false)
})

test('saved task filters preserve multiple choices and date bounds without exposing private assignees', async t => {
  const { store, owner, command, view, space, file, organizationId, addMember } = await fixture(t)
  const reader = await addMember('member', [space.id])
  const other = command({ type: 'space.create', name: 'Other', key: 'OTHER', visibility: 'private', description: '' }).id
  const foreignIteration = command({
    type: 'iteration.save', spaceId: other, name: 'Foreign sprint', description: '', startDate: '2026-11-20', endDate: '2026-12-04',
  }).id
  const agent = store.saveAgent(owner.token, organizationId, {
    id: null, spaceId: space.id, visibility: 'private',
    config: { name: 'Private assignee', avatar: 'code', description: '', instructions: 'Test', runtime: { runtimeId: 'codex', access: 'read-only' } },
  })
  const save = filters => command({ type: 'taskView.save', spaceId: space.id, name: 'Filtered', filters, layout: 'board', collapsedStatuses: [] })
  const created = save({
    choices: { status: ['todo', 'doing', 'doing'], priority: ['high'], assignee: [`agent:${agent}`] },
    date: { field: 'due', from: '2026-11-20', to: '2026-11-30' },
    archivedOnly: true,
  })
  const readFilters = project => project.savedViews.find(item => item.id === created.id).filters
  assert.deepEqual(readFilters(view().project).choices.status, ['todo', 'doing'])
  assert.deepEqual(readFilters(view(reader).project).choices.assignee, ['unavailable-agent'])
  assert.throws(() => save({ choices: { iterationId: [foreignIteration] } }))
  assert.throws(() => save({ choices: { status: 'todo' } }))
  assert.throws(() => save({ choices: { unexpected: ['todo'] } }))
  assert.throws(() => save({ date: { field: 'due', from: '2026-11-30', to: '2026-11-20' } }))
  const reopened = new TeamStore(file, 'Fixture user')
  const persisted = readFilters(reopened.snapshot(owner.token, organizationId).project)
  assert.deepEqual(persisted.choices.assignee, [`agent:${agent}`])
  assert.deepEqual(persisted.date, { field: 'due', from: '2026-11-20', to: '2026-11-30' })
  assert.equal(persisted.archivedOnly, true)
})

test('bulk due date and epic changes persist and reject inaccessible epics atomically', async t => {
  const { command, view, space } = await fixture(t)
  const create = title => command({ type: 'task.create', spaceId: space.id, input: { title, description: '' } }).id
  const ids = [create('One'), create('Two')]
  const other = command({ type: 'space.create', name: 'Other', key: 'OTHER', visibility: 'private', description: '' }).id
  const epic = spaceId => command({ type: 'epic.save', spaceId, name: 'Release', description: '', status: 'planned', priority: 'none' }).id
  const epicId = epic(space.id)
  const otherEpicId = epic(other)
  const bulk = patch => command({ type: 'task.bulkUpdate', ids, patch })
  const saved = id => command({ type: 'taskView.save', spaceId: space.id, name: 'Scope', filters: { epicId: id }, layout: 'list', collapsedStatuses: [] })
  const tasks = () => view().project.tasks.filter(task => ids.includes(task.id))
  assert.throws(() => bulk({ epicId: otherEpicId, dueDate: '2026-12-25' }))
  assert.throws(() => saved(otherEpicId))
  assert.ok(tasks().every(task => !task.dueDate))
  bulk({ epicId, dueDate: '2026-12-25' })
  assert.ok(tasks().every(task => task.epicId === epicId && task.dueDate === '2026-12-25'))
  const savedId = saved(epicId).id
  assert.equal(view().project.savedViews.find(item => item.id === savedId)?.filters.epicId, epicId)
  bulk({ epicId: null, dueDate: null })
  assert.ok(tasks().every(task => !task.epicId && !task.dueDate))
})

test('completion time records a transition and survives unrelated task edits', async t => {
  const { command, view, space } = await fixture(t)
  const { id } = command({ type: 'task.create', spaceId: space.id, input: { title: 'Report', description: '' } })
  const task = () => view().project.tasks.find(item => item.id === id)
  assert.equal(task().completedAt, undefined)
  command({ type: 'task.bulkUpdate', ids: [id], patch: { status: 'done' } })
  const completedAt = task().completedAt
  assert.ok(Number.isFinite(completedAt))
  command({ type: 'task.update', id, patch: { title: 'Finished report' } })
  assert.equal(task().completedAt, completedAt)
  command({ type: 'task.update', id, patch: { status: 'doing' } })
  assert.equal(task().completedAt, undefined)
})

test('task type icon and color persist and reject invalid values', async t => {
  const { owner, space, command, view, file, organizationId } = await fixture(t)
  const id = command({ type: 'project.type', spaceId: space.id, name: 'Incident', fieldIds: [], statusIds: [], icon: 'bug', color: 'red' }).id
  assert.throws(() => command({ type: 'project.type', spaceId: space.id, id, name: 'Incident', fieldIds: [], statusIds: [], icon: 'invalid', color: 'red' }))
  command({ type: 'project.type', spaceId: space.id, id, name: 'Incident', fieldIds: [], statusIds: [] })
  const reopened = new TeamStore(file, 'Fixture user')
  const type = reopened.snapshot(owner.token, organizationId).project.configs.find(item => item.spaceId === space.id).types.find(item => item.id === id)
  assert.equal(type.icon, 'bug')
  assert.equal(type.color, 'red')
})

test('shared field sync validates all spaces before changing any and detaches without deleting values', async () => {
  const { syncExistingSharedField } = await import('../out/team-server/team/project.js')
  const { defaultProjectConfig, emptyProject } = await import('../out/team-server/shared/project.js')
  const project = emptyProject()
  const first = defaultProjectConfig('one'), second = defaultProjectConfig('two')
  first.fields.push({ id: 'shared', name: 'Platform', kind: 'select', options: ['A', 'B'], shared: true })
  second.fields.push({ id: 'shared', name: 'Platform', kind: 'select', options: ['A', 'B'], shared: true })
  project.configs.push(first, second)
  project.tasks.push({ spaceId: 'two', fields: { shared: 'B' } })
  const spaces = [{ id: 'one', memberIds: [] }, { id: 'two', memberIds: [] }]
  const before = structuredClone(first.fields[0])
  assert.throws(() => syncExistingSharedField(project, { id: 'shared', name: 'Changed', kind: 'select', options: ['A'], shared: true }, spaces, undefined, before))
  assert.equal(first.fields[0].name, 'Platform')
  syncExistingSharedField(project, { id: 'shared', name: 'Changed', kind: 'select', options: ['A', 'B', 'C'], shared: true }, spaces, undefined, before)
  assert.deepEqual(second.fields[0].options, ['A', 'B', 'C'])
  syncExistingSharedField(project, { id: 'shared', name: 'Changed', kind: 'select', options: ['A', 'B', 'C'], shared: false }, spaces)
  assert.equal(first.fields[0].shared, false)
  assert.equal(project.tasks[0].fields.shared, 'B')
})

test('organization shared fields synchronize, validate atomically, persist, and detach', async t => {
  const { owner, command, view, space, file, organizationId } = await fixture(t)
  const other = command({ type: 'space.create', name: 'Other', key: 'OTHER', description: '', visibility: 'private' }).id
  const save = patch => command({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: space.id, name: 'Platform', kind: 'select', options: ['A', 'B'], syncExisting: true, ...patch } })
  const id = save({}).id
  for (const spaceId of [space.id, other]) {
    assert.ok(view().project.configs.find(config => config.spaceId === spaceId).fields.some(field => field.id === id && field.shared))
    assert.throws(() => command({ type: 'project.field', spaceId, id, name: 'Local', kind: 'text' }), /共享字段/)
  }
  const type = command({ type: 'project.type', spaceId: other, name: 'Delivery', fieldIds: [id], statusIds: [] }).id
  const task = command({ type: 'task.create', spaceId: other, input: { title: 'Task', description: '', typeId: type, fields: { [id]: 'B' } } }).id
  assert.throws(() => save({ id, options: ['A'] }), /不兼容/)
  assert.deepEqual(view().organizationTaskDefaults.fields.find(field => field.id === id).options, ['A', 'B'])
  save({ id, options: ['A', 'B', 'C'] })
  assert.deepEqual(view().project.configs.find(config => config.spaceId === other).fields.find(field => field.id === id).options, ['A', 'B', 'C'])
  const reopened = new TeamStore(file, 'Fixture user')
  assert.equal(reopened.snapshot(owner.token, organizationId).project.tasks.find(item => item.id === task).fields[id], 'B')
  save({ id, syncExisting: false })
  command({ type: 'project.field', spaceId: other, id, name: 'Local', kind: 'select', options: ['A', 'B', 'C'] })
  assert.equal(view().project.configs.find(config => config.spaceId === other).fields.find(field => field.id === id).name, 'Local')
})

test('automatic iteration scheduling is idempotent and rolls unfinished tasks forward', async () => {
  const { reconcileAutomaticIterations } = await import('../out/team-server/team/project.js')
  const { defaultProjectConfig, emptyProject } = await import('../out/team-server/shared/project.js')
  const project = emptyProject(), config = defaultProjectConfig('space')
  config.iterationDurationWeeks = 1
  config.iterationAutomation = { anchorDate: '2026-01-05', cooldownWeeks: 1, startWeekday: 1, futureCount: 2, activeTasks: false, doingTasks: false, doneTasks: false }
  project.configs.push(config)
  assert.equal(reconcileAutomaticIterations(project, ['space'], new Date(2026, 0, 5)), true)
  assert.equal(project.iterations.filter(item => item.status === 'active').length, 1)
  const active = project.iterations.find(item => item.status === 'active')
  project.tasks.push({ id: 'task', spaceId: 'space', iterationId: active.id, status: 'todo', archived: false, updatedAt: 0, activity: [] })
  assert.equal(reconcileAutomaticIterations(project, ['space'], new Date(2026, 0, 5)), false)
  assert.equal(reconcileAutomaticIterations(project, ['space'], new Date(2026, 0, 13)), true)
  assert.equal(active.status, 'completed')
  assert.equal(project.tasks[0].iterationId, project.iterations.find(item => item.startDate === '2026-01-19').id)
  assert.equal(reconcileAutomaticIterations(project, ['space'], new Date(2026, 0, 19)), true)
  assert.equal(project.iterations.find(item => item.startDate === '2026-01-19').status, 'active')
})

test('automatic iteration settings persist, validate and stop maintenance in manual mode', async t => {
  const { owner, command, view, space, file, organizationId } = await fixture(t)
  const automation = { enabled: true, cooldownWeeks: 0, startWeekday: new Date().getDay(), futureCount: 2, activeTasks: false, doingTasks: false, doneTasks: false }
  assert.throws(() => command({ type: 'project.iterationSettings', spaceId: space.id, enabled: true, durationWeeks: 2, automation: { ...automation, futureCount: 0 } }))
  command({ type: 'project.iterationSettings', spaceId: space.id, enabled: true, durationWeeks: 2, automation })
  const count = view().project.iterations.length
  assert.ok(count >= 2)
  assert.equal(view().project.iterations.length, count)
  const reopened = new TeamStore(file, 'Fixture user')
  assert.equal(reopened.snapshot(owner.token, organizationId).project.configs.find(item => item.spaceId === space.id).iterationAutomation.futureCount, 2)
  command({ type: 'project.iterationSettings', spaceId: space.id, enabled: true, durationWeeks: 2, automation: { ...automation, enabled: false } })
  assert.equal(view().project.configs.find(item => item.spaceId === space.id).iterationAutomation, undefined)
  assert.equal(view().project.iterations.length, count)
})

test('member fields accept scoped members, agents, and crews while preserving legacy values', async () => {
  const { applyProject, projectView } = await import('../out/team-server/team/project.js')
  const { emptyProject } = await import('../out/team-server/shared/project.js')
  const project = emptyProject()
  const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 's', key: 'S', role: 'admin', archived: false, memberIds: ['person'] }],
    usableAgent: (space, id) => space === 's' && id === 'allowed', canSeeAgent: (space, id) => space === 's' && id === 'allowed',
    canSeeCrew: (space, id) => space === 's' && id === 'crew' }
  const fieldId = applyProject(project, scope, { type: 'project.field', spaceId: 's', name: 'Owner', kind: 'member' }).id
  const typeId = applyProject(project, scope, { type: 'project.type', spaceId: 's', name: 'Delivery', fieldIds: [fieldId], statusIds: [] }).id
  const taskId = applyProject(project, scope, { type: 'task.create', spaceId: 's', input: { title: 'Task', description: '', typeId, fields: { [fieldId]: 'person' } } }).id
  assert.throws(() => applyProject(project, scope, { type: 'task.update', id: taskId, patch: { fields: { [fieldId]: 'agent:allowed' } } }))
  applyProject(project, scope, { type: 'project.field', spaceId: 's', id: fieldId, name: 'Owner', kind: 'member', memberScope: 'all' })
  for (const value of ['agent:allowed', 'crew:crew', 'person']) {
    applyProject(project, scope, { type: 'task.update', id: taskId, patch: { fields: { [fieldId]: value } } })
    assert.equal(project.tasks[0].fields[fieldId], value)
  }
  for (const value of ['agent:other', 'crew:other', 'other']) assert.throws(() => applyProject(project, scope, { type: 'task.update', id: taskId, patch: { fields: { [fieldId]: value } } }))
  applyProject(project, scope, { type: 'task.update', id: taskId, patch: { fields: { [fieldId]: 'agent:allowed' } } })
  const restricted = { ...scope, usableAgent: () => false, canSeeAgent: () => false }
  assert.equal(projectView(project, restricted).tasks[0].fields[fieldId], undefined)
  applyProject(project, restricted, { type: 'task.update', id: taskId, patch: { fields: {} } })
  assert.equal(project.tasks[0].fields[fieldId], 'agent:allowed')
})

test('organization default priority applies to new tasks and imports without overriding explicit values', async t => {
  const { owner, command, view, space, file, organizationId, addMember } = await fixture(t)
  const guest = await addMember('member', [space.id])
  const update = { type: 'organization.update', name: 'Organization', description: '', defaultPriority: 'high' }
  assert.throws(() => command(update, guest))
  assert.throws(() => command({ ...update, defaultPriority: 'invalid' }))
  assert.equal(view().organizationTaskDefaults.defaultPriority, undefined)
  const original = command({ type: 'task.create', spaceId: space.id, input: { title: 'Before', description: '' } }).id
  command(update)
  const defaultTask = command({ type: 'task.create', spaceId: space.id, input: { title: 'Default', description: '' } }).id
  const explicitTask = command({ type: 'task.create', spaceId: space.id, input: { title: 'Explicit', description: '', priority: 'none' } }).id
  command({ type: 'task.import', spaceId: space.id, items: [{ title: 'Imported default', description: '' }, { title: 'Imported explicit', description: '', priority: 'low' }] })
  const tasks = view().project.tasks
  assert.equal(tasks.find(task => task.id === original).priority, 'none')
  assert.equal(tasks.find(task => task.id === defaultTask).priority, 'high')
  assert.equal(tasks.find(task => task.id === explicitTask).priority, 'none')
  assert.equal(tasks.find(task => task.title === 'Imported default').priority, 'high')
  assert.equal(tasks.find(task => task.title === 'Imported explicit').priority, 'low')
  const reopened = new TeamStore(file, 'Fixture user')
  assert.equal(reopened.snapshot(owner.token, organizationId).organizationTaskDefaults.defaultPriority, 'high')
})

test('priority level configuration preserves historical lowest and rejects new lowest in four-level mode', async t => {
  const { command, view, space } = await fixture(t)
  const settings = { type: 'organization.update', name: 'Org', description: '', defaultPriority: 'none' }
  const create = priority => command({ type: 'task.create', spaceId: space.id, input: { title: 'Item', description: '', priority } })
  assert.throws(() => create('lowest'), /五级/)
  assert.throws(() => command({ type: 'task.import', spaceId: space.id, items: [{ title: 'Import', description: '', priority: 'lowest' }] }), /五级/)
  assert.equal(view().organizationTaskDefaults.priorityLevels, undefined)
  command({ ...settings, priorityLevels: 5 })
  const id = create('lowest').id
  command({ ...settings, priorityLevels: 4 })
  assert.equal(view().project.tasks.find(item => item.id === id).priority, 'lowest')
  command({ type: 'task.update', id, patch: { title: 'Still lowest', priority: 'lowest' } })
  assert.throws(() => create('lowest'), /五级/)
  assert.throws(() => command({ ...settings, priorityLevels: 4, defaultPriority: 'lowest' }), /五级/)
  assert.equal(view().organizationTaskDefaults.priorityLevels, 4)
})

test('folder imports commit through the workspace store and survive reload', async t => {
  const { owner, file, space, command, organizationId, view, addMember } = await fixture(t)
  const guest = await addMember('guest', [space.id])
  const request = { type: 'document.importTree', spaceId: space.id, files: [{ path: 'Bundle/a.md', content: '# A' }, { path: 'Bundle/sub/b.txt', content: 'B' }] }
  assert.throws(() => command(request, guest))
  assert.equal(view().documents.length, 0)
  const result = command(request)
  assert.equal(view().documents.find(item => item.id === result.id).title, 'Bundle')
  const before = view().documents.length
  assert.throws(() => command({ ...request, files: [...request.files, { path: 'Bundle/bad.csv', content: '"' }] }))
  assert.equal(view().documents.length, before)
  const reopened = new TeamStore(file, 'Fixture user')
  const docs = reopened.snapshot(owner.token, organizationId).documents
  const root = docs.find(item => item.id === result.id)
  const sub = docs.find(item => item.parentId === root.id && item.title === 'sub')
  assert.ok(docs.find(item => item.parentId === sub.id && item.title === 'b.txt'))
})


test('timeline display scale validates and survives saved views and space defaults', async t => {
  const { owner, space, command, view, file, organizationId } = await fixture(t)
  const legacy = defaultTaskDisplay('gantt')
  const save = display => command({ type: 'taskView.save', spaceId: space.id, name: 'Timeline', filters: {}, layout: 'gantt', collapsedStatuses: [], display })
  const legacyId = save(legacy).id
  assert.equal(view().project.savedViews.find(item => item.id === legacyId).display.timelineScale, undefined)
  const id = save({ ...legacy, timelineScale: 'month' }).id
  command({ type: 'project.taskDisplayDefaults', spaceId: space.id, layout: 'gantt', display: { ...legacy, timelineScale: 'day' } })
  const reopened = new TeamStore(file, 'Fixture user')
  const project = reopened.snapshot(owner.token, organizationId).project
  assert.equal(project.savedViews.find(item => item.id === id).display.timelineScale, 'month')
  assert.equal(project.configs.find(item => item.spaceId === space.id).taskDisplayDefaults.display.timelineScale, 'day')
  assert.throws(() => save({ ...legacy, timelineScale: 'year' }))
})

test('list nesting stores explicit flat mode and accepts legacy views without a nesting setting', async t => {
  const { owner, space, command, view, file, organizationId } = await fixture(t)
  const legacy = defaultTaskDisplay('list')
  const save = (name, display) => command({ type: 'taskView.save', spaceId: space.id, name, filters: {},
    layout: 'list', collapsedStatuses: [], display }).id
  const legacyId = save('Legacy list', legacy)
  const flatId = save('Flat list', { ...legacy, nestSubtasks: false, showSubtasks: true })
  const nestedId = save('Nested list', { ...legacy, nestSubtasks: true })
  assert.equal(view().supportsTaskListNesting, true)
  assert.equal(view().project.savedViews.find(item => item.id === legacyId).display.nestSubtasks, undefined)
  assert.throws(() => save('Invalid', { ...legacy, nestSubtasks: 'false' }))
  command({ type: 'project.taskDisplayDefaults', spaceId: space.id, layout: 'list', display: { ...legacy, nestSubtasks: false } })
  const reopened = new TeamStore(file, 'Fixture user')
  const project = reopened.snapshot(owner.token, organizationId).project
  assert.equal(project.savedViews.find(item => item.id === flatId).display.nestSubtasks, false)
  assert.equal(project.savedViews.find(item => item.id === flatId).display.showSubtasks, true)
  assert.equal(project.savedViews.find(item => item.id === nestedId).display.nestSubtasks, true)
  assert.equal(project.configs.find(item => item.spaceId === space.id).taskDisplayDefaults.display.nestSubtasks, false)
})

test('moving a task tree enforces roles and stale revisions, retains content and never reuses numbers', async t => {
  const { store, owner, space, command, view, file, organizationId, addMember } = await fixture(t)
  const target = command({ type: 'space.create', name: 'Destination', key: 'DST', visibility: 'private', description: '' }).id
  const member = await addMember('member', [space.id, target])
  const label = command({ type: 'project.label', spaceId: space.id, name: 'Local' }).id
  const cycle = command({ type: 'iteration.save', spaceId: space.id, name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-01-14' }).id
  const rootId = command({ type: 'task.create', spaceId: space.id, input: { title: 'Root', description: 'Keep text', labels: [label], iterationId: cycle, assignee: { kind: 'member', id: member.account.id } } }).id
  const childId = command({ type: 'task.create', spaceId: space.id, input: { title: 'Child', description: '', parentId: rootId } }).id
  command({ type: 'task.comment', id: rootId, body: 'Keep comment' })
  command({ type: 'task.link', id: rootId, title: 'Source', url: 'https://example.com' })
  const doc = command({ type: 'document.create', spaceId: space.id, format: 'markdown', title: 'Plan', content: 'Private document' }).id
  command({ type: 'document.link', id: doc, taskId: rootId, linked: true })
  const before = view().project.tasks.find(task => task.id === rootId)
  const move = { type: 'task.moveSpace', id: rootId, spaceId: target, ifUpdatedAt: before.updatedAt }
  assert.throws(() => command(move, member), /权限/)
  command({ type: 'space.member', id: space.id, accountId: member.account.id, role: 'admin' })
  command({ type: 'space.member', id: target, accountId: member.account.id, role: 'guest' })
  assert.throws(() => command(move, member), /权限/)
  command({ type: 'space.member', id: target, accountId: member.account.id, role: 'member' })
  assert.throws(() => command({ ...move, ifUpdatedAt: before.updatedAt - 1 }), /更新/)
  assert.equal(view().project.tasks.find(task => task.id === rootId).spaceId, space.id)
  command(move)
  const project = view().project
  const root = project.tasks.find(task => task.id === rootId), child = project.tasks.find(task => task.id === childId)
  assert.equal(root.spaceId, target); assert.equal(root.key, 'DST-1'); assert.equal(child.key, 'DST-2'); assert.equal(child.parentId, rootId)
  assert.equal(root.description, 'Keep text'); assert.equal(root.comments[0].body, 'Keep comment'); assert.equal(root.links[0].url, 'https://example.com/')
  assert.deepEqual(root.labels, []); assert.equal(root.iterationId, undefined); assert.equal(root.assignee.id, member.account.id)
  assert.match(root.activity.at(-1).detail, /标签/)
  assert.deepEqual(view().documents.find(item => item.id === doc).taskIds, [])
  const next = command({ type: 'task.create', spaceId: space.id, input: { title: 'Next', description: '' } }).id
  assert.equal(view().project.tasks.find(task => task.id === next).number, 3)
  command({ type: 'task.moveSpace', id: rootId, spaceId: space.id })
  assert.equal(view().project.tasks.find(task => task.id === rootId).key, `${space.key}-4`)
  assert.deepEqual(view().documents.find(item => item.id === doc).taskIds, [rootId])
  const reopened = new TeamStore(file, 'Fixture user')
  const token = owner.token
  const afterRestart = reopened.command(token, organizationId, { type: 'task.create', spaceId: target, input: { title: 'After restart', description: '' } }).id
  assert.equal(reopened.snapshot(token, organizationId).project.tasks.find(task => task.id === afterRestart).key, 'DST-3')
  assert.ok(owner.account.id)
})

test('moving tasks does not grant destination users access to source conversations or documents', async t => {
  const { store, owner, space, command, view, organizationId, addMember } = await fixture(t)
  const target = command({ type: 'space.create', name: 'Private destination', key: 'MOVE', visibility: 'private', description: '' }).id
  const sourceUser = await addMember('member', [space.id])
  const targetUser = await addMember('guest', [target])
  const taskId = command({ type: 'task.create', spaceId: space.id, input: { title: 'Moving', description: '' } }).id
  const document = command({ type: 'document.create', spaceId: space.id, format: 'markdown', title: 'Source only', content: 'Secret' }).id
  command({ type: 'document.link', id: document, taskId, linked: true })
  const turn = store.beginTurn(owner.token, organizationId, { conversationId: null, taskId, prompt: 'Source private chat', attachments: [], runtime: { runtimeId: 'codex', access: 'read-only' } })
  store.finishTurn(owner.token, { conversationId: turn.chat.id, lease: turn.lease, state: 'completed', reply: 'Private' })
  command({ type: 'task.moveSpace', id: taskId, spaceId: target })
  assert.ok(view(targetUser).project.tasks.some(task => task.id === taskId))
  assert.equal(view(sourceUser).project.tasks.some(task => task.id === taskId), false)
  assert.equal(view(targetUser).documents.some(item => item.id === document), false)
  assert.equal(view(targetUser).conversations.some(item => item.id === turn.chat.id), false)
  assert.equal(view(sourceUser).documents.some(item => item.id === document), true)
  assert.equal(view().conversations.find(item => item.id === turn.chat.id).sharing.taskId, taskId)
})

test('default task status preserves legacy behavior, validates permissions and respects type restrictions', async t => {
  const f = await fixture(t), guest = await f.addMember('guest', [f.space.id])
  const config = () => f.view().project.configs.find(item => item.spaceId === f.space.id) ?? defaultProjectConfig(f.space.id)
  const task = id => f.view().project.tasks.find(item => item.id === id)
  const create = input => f.command({ type: 'task.create', spaceId: f.space.id, input: { title: 'Task', description: '', ...input } }).id
  const legacy = create({})
  assert.equal(config().defaultStatusId, undefined)
  assert.equal(task(legacy).status, 'todo')
  const custom = f.command({ type: 'project.status', spaceId: f.space.id, name: 'Review queue', group: 'doing' }).id
  const set = { type: 'project.statusDefault', spaceId: f.space.id, statusId: custom }
  assert.throws(() => f.command(set, guest))
  assert.throws(() => f.command({ ...set, statusId: 'missing' }))
  f.command(set)
  assert.equal(config().defaultStatusId, custom)
  assert.equal(task(create({})).status, custom)
  assert.equal(task(create({ status: 'done' })).status, 'done')
  assert.equal(task(legacy).status, 'todo')
  const triaged = create({ status: 'triage' })
  assert.equal(task(triaged).status, 'triage')
  f.command({ type: 'task.triage', id: triaged, action: 'accept' })
  assert.equal(task(triaged).status, 'todo')
  f.command({ type: 'task.import', spaceId: f.space.id, items: [
    { title: 'No imported status', description: '' }, { title: 'Imported duplicate', description: '', status: 'duplicate' },
  ] })
  assert.equal(f.view().project.tasks.find(item => item.title === 'No imported status').status, custom)
  assert.equal(f.view().project.tasks.find(item => item.title === 'Imported duplicate').status, 'canceled')
  const restricted = f.command({ type: 'project.type', spaceId: f.space.id, name: 'Restricted', fieldIds: [], statusIds: ['todo', 'done'] }).id
  assert.equal(task(create({ typeId: restricted })).status, 'todo')
  f.command({ ...set, statusId: null })
  assert.equal(config().defaultStatusId, undefined)
  assert.equal(task(create({})).status, 'todo')
})

test('same-group reorder is atomic and stale-safe, preserving tasks and other groups', async t => {
  const f = await fixture(t), guest = await f.addMember('guest', [f.space.id])
  const config = () => f.view().project.configs.find(item => item.spaceId === f.space.id) ?? defaultProjectConfig(f.space.id)
  const add = name => f.command({ type: 'project.status', spaceId: f.space.id, name, group: 'doing' }).id
  const first = add('Review'), second = add('Verify')
  const existing = f.command({ type: 'task.create', spaceId: f.space.id, input: { title: 'Existing', description: '', status: first } }).id
  const group = () => config().statuses.filter(status => status.group === 'doing').map(status => status.id)
  const before = group(), other = config().statuses.filter(status => status.group !== 'doing').map(status => status.id)
  const reorder = { type: 'project.statusReorder', spaceId: f.space.id, group: 'doing', expectedIds: before, orderedIds: [...before].reverse() }
  assert.throws(() => f.command(reorder, guest))
  assert.throws(() => f.command({ ...reorder, orderedIds: [first, 'done', second] }))
  assert.throws(() => f.command({ ...reorder, orderedIds: [first, first, second] }))
  assert.deepEqual(group(), before)
  f.command(reorder)
  assert.deepEqual(group(), [...before].reverse())
  assert.deepEqual(config().statuses.filter(status => status.group !== 'doing').map(status => status.id), other)
  assert.equal(f.view().project.tasks.find(task => task.id === existing).status, first)
  assert.throws(() => f.command(reorder))
  assert.deepEqual(group(), [...before].reverse())
})

test('organization defaults and copied spaces inherit independent status order and default across restart', async t => {
  const f = await fixture(t), template = command => f.command({ type: 'organization.taskDefaults', command: { spaceId: f.space.id, ...command } })
  const one = template({ type: 'project.status', name: 'First review', group: 'doing' }).id
  const two = template({ type: 'project.status', name: 'Second review', group: 'doing' }).id
  const orgConfig = () => f.view().workspace?.organizationTaskDefaults ?? f.view().organizationTaskDefaults
  const before = orgConfig().statuses.filter(item => item.group === 'doing').map(item => item.id)
  template({ type: 'project.statusReorder', group: 'doing', expectedIds: before, orderedIds: [...before].reverse() })
  template({ type: 'project.statusDefault', statusId: one })
  const first = f.command({ type: 'space.create', name: 'Template', key: 'TMPL', description: '', visibility: 'private' }).id
  const copy = f.command({ type: 'space.create', name: 'Copy', key: 'COPY', description: '', visibility: 'private', copyFrom: first }).id
  const config = id => f.view().project.configs.find(item => item.spaceId === id)
  const ids = id => config(id).statuses.filter(item => item.group === 'doing').map(item => item.id)
  assert.deepEqual(ids(first), [...before].reverse()); assert.deepEqual(ids(copy), ids(first))
  assert.equal(config(first).defaultStatusId, one); assert.equal(config(copy).defaultStatusId, one)
  f.command({ type: 'project.statusDefault', spaceId: copy, statusId: two })
  f.command({ type: 'project.statusReorder', spaceId: copy, group: 'doing', expectedIds: ids(copy), orderedIds: before })
  assert.equal(config(first).defaultStatusId, one); assert.deepEqual(ids(first), [...before].reverse())
  const reopened = new TeamStore(f.file, 'Fixture user'), view = reopened.snapshot(f.owner.token, f.organizationId)
  assert.equal(view.organizationTaskDefaults.defaultStatusId, one)
  assert.equal(view.project.configs.find(item => item.spaceId === copy).defaultStatusId, two)
  assert.deepEqual(view.project.configs.find(item => item.spaceId === copy).statuses.filter(item => item.group === 'doing').map(item => item.id), before)
})
