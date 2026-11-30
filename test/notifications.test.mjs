import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { NotificationCursor, notificationDefaults, notificationPreferencesVersion, parseNotificationCategories, readNotificationPreferences } from '../src/shared/notification-preferences.ts'
import { sendSlackNotification, slackWebhookUrl } from '../src/main/slack-notifications.ts'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { categorizeInbox } = await vite.ssrLoadModule('/src/shared/inbox-items.ts')

test('preferences preserve all inbox categories by default and validate channel events', () => {
  assert.deepEqual(notificationDefaults(), { inbox: ['invite', 'assign', 'run', 'forward', 'task-update'], desktop: [], slack: [] })
  assert.deepEqual(parseNotificationCategories(['forward', 'invite', 'forward']), ['invite', 'forward'])
  for (const bad of [null, 'assign', ['toString'], ['__proto__'], ['assign', 5]]) {
    assert.throws(() => parseNotificationCategories(bad), /通知事件无效/)
  }
})

test('the new inbox event extends unfiltered legacy inboxes and preserves explicit mutes', () => {
  const oldEvents = ['invite', 'assign', 'run', 'forward']
  const migrated = readNotificationPreferences({ inbox: oldEvents, desktop: oldEvents, slack: ['run'] })
  assert.deepEqual(migrated, { inbox: [...oldEvents, 'task-update'], desktop: oldEvents, slack: ['run'] })
  assert.deepEqual(readNotificationPreferences({ inbox: ['invite'] }).inbox, ['invite'])
  assert.deepEqual(readNotificationPreferences({ inbox: [] }).inbox, [])
  assert.deepEqual(readNotificationPreferences({ version: notificationPreferencesVersion, inbox: oldEvents }).inbox, oldEvents)
})

test('new notifications are deduplicated, and a fresh account or organization starts from its own baseline', () => {
  const cursor = new NotificationCursor()
  const first = { id: 'first', state: 'active' }
  const second = { id: 'second', state: 'active' }
  const cleared = { id: 'dismissed', state: 'cleared' }
  const later = { id: 'later', state: 'later' }
  assert.deepEqual(cursor.update('account-1:org-1', [first]), [])
  assert.deepEqual(cursor.update('account-1:org-1', [first, second, cleared, later]), [second])
  assert.deepEqual(cursor.update('account-1:org-1', [first, second, { ...cleared, state: 'active' }, { ...later, state: 'active' }]), [])
  assert.deepEqual(cursor.update('account-2:org-1', [{ id: 'private', state: 'active' }]), [])
  assert.deepEqual(cursor.update('account-1:org-2', [first, second]), [])
})

test('inbox and notification dispatch see only current assignments and preserve snooze dispositions', () => {
  const assignment = { id: 'one', key: 'A-1', title: 'Review', assignee: { kind: 'member', id: 'reader' }, spaceId: 'space', status: 'todo', updatedAt: 1 }
  const result = categorizeInbox({ account: { current: { id: 'reader' } }, conversations: [], workspace: {
    chatInvitations: [], agentRequests: [], inbox: [{ id: 'assignment:one', state: 'later', until: 20 }],
    project: { configs: [{ spaceId: 'space', statuses: [{ id: 'closed', group: 'done' }, { id: 'double', group: 'duplicate' }] }], tasks: [
      assignment, { ...assignment, id: 'two', archived: true }, { ...assignment, id: 'closed', status: 'closed' },
      { ...assignment, id: 'duplicate', status: 'double' },
      { ...assignment, id: 'peer', assignee: { kind: 'member', id: 'other' } },
    ] },
  } }, 10)
  assert.deepEqual(result.map(item => [item.id, item.state, item.category]), [['assignment:one', 'later', 'assign']])
})

test('followed task updates retain their stable identity, timing and authorized navigation target', () => {
  const result = categorizeInbox({ account: { current: { id: 'reader' } }, conversations: [], workspace: {
    chatInvitations: [], agentRequests: [], inbox: [{ id: 'task-update:comment', state: 'later', until: 30 }],
    taskNotifications: [
      { id: 'task-update:status', taskId: 'task', title: 'A-1 Review', detail: '更新了任务', createdAt: 10 },
      { id: 'task-update:comment', taskId: 'task', commentId: 'comment', title: 'A-1 Review', detail: '添加了评论', createdAt: 20 },
    ],
  } }, 25)
  assert.deepEqual(result.map(({ id, category, state, resource }) => [id, category, state, resource]), [
    ['task-update:comment', 'task-update', 'later', { kind: 'task-comment', id: 'task', commentId: 'comment' }],
    ['task-update:status', 'task-update', 'active', { kind: 'task', id: 'task' }],
  ])
})

test('automation results use visible conversation and task names while retaining their stable notification IDs', () => {
  const task = { id: 'task', key: 'A-42', title: 'Review checklist' }
  const chat = { id: 'chat', title: 'Checklist rule', sharing: { ownerId: 'reader', taskId: task.id }, turns: [] }
  const notification = { id: 'automation-result:chat', state: 'completed', createdAt: 20, conversationId: chat.id }
  const snapshot = {
    account: { current: { id: 'reader', uiLanguage: 'en' } }, conversations: [chat], workspace: {
      chatInvitations: [], agentRequests: [], project: { tasks: [task] },
      operations: { notifications: [notification], runs: [{ conversationId: chat.id, title: chat.title, state: 'completed' }] },
      inbox: [{ id: notification.id, state: 'cleared' }],
    },
  }
  const fields = ({ id, title, detail, state, resource }) => ({ id, title, detail, state, resource })
  assert.deepEqual(categorizeInbox(snapshot, 25).map(fields), [{
    id: notification.id, title: chat.title, detail: 'Run completed · A-42 Review checklist', state: 'cleared',
    resource: { kind: 'conversation', id: chat.id },
  }])
  assert.equal(categorizeInbox({ ...snapshot, workspace: { ...snapshot.workspace, project: undefined } }, 25)[0].detail, 'Run completed')
  assert.deepEqual(categorizeInbox({ ...snapshot, conversations: [], workspace: {
    ...snapshot.workspace, operations: { runs: [], notifications: [{ ...notification, conversationId: undefined }] },
  } }, 25).map(fields), [{
    id: notification.id, title: 'Automation result', detail: 'Run completed', state: 'cleared', resource: undefined,
  }])
})

const webhook = 'https://hooks.slack.com/services/TTEST/BTEST/abc123'
test('Slack dispatch validates the webhook, uses a bounded POST, and hides credentials from errors', async () => {
  for (const value of [undefined, 'http://hooks.slack.com/services/A/B/C', `${webhook}?join=1`, `${webhook}/extra`,
    'https://user@hooks.slack.com/services/A/B/C', 'https://hooks.slack.com.evil.test/services/A/B/C']) {
    assert.equal(slackWebhookUrl(value), undefined)
  }
  assert.equal(slackWebhookUrl(webhook), webhook)
  await sendSlackNotification(webhook, '任务指派 1 项', async (url, init) => {
    assert.equal(url, webhook)
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    assert.deepEqual(JSON.parse(init.body), { text: '任务指派 1 项', mrkdwn: false })
    return new Response('ok')
  })
  await assert.rejects(() => sendSlackNotification(webhook, 'test', async () => new Response(webhook, { status: 429 })), /频率受限/)
  await assert.rejects(() => sendSlackNotification(webhook, 'test', async () => { throw new Error(webhook) }), error => !error.message.includes(webhook) && /无法确认/.test(error.message))
})
