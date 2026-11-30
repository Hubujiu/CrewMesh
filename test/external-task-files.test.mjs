import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { decodeTransferFile, transferAdapters, transferBatches } from '../out/team-server/shared/transfer.js'
import { trelloBoardFixture, zentaoBugCsv } from './fixtures/external-task-files.mjs'

const adapter = name => transferAdapters.find(value => value.id === name)

test('Trello board keeps list context, checks and source identity while splitting large imports', () => {
  const board = trelloBoardFixture(205)
  const preview = adapter('trello').parse(JSON.stringify(board))
  assert.equal(preview.source.name, board.name)
  assert.equal(preview.source.skippedArchived, 2)
  assert.deepEqual(preview.source.groups.map(({ name, total, status }) => [name, total, status]),
    [['Review queue', 103, undefined], ['To Do', 102, 'todo']])
  assert.equal(preview.errors.length, 0)
  assert.equal(preview.items.length, 205)
  const [first] = preview.items
  assert.deepEqual(first.external, { provider: 'trello', id: board.cards[0].id, url: board.cards[0].shortUrl })
  assert.equal(first.startDate, '2026-11-20')
  assert.equal(first.dueDate, '2026-11-22')
  assert.match(first.description, /原描述[\s\S]*Review queue[\s\S]*交付[\s\S]*\[x\] 确认范围[\s\S]*\[ \] 发布/)
  const payload = preview.items.map(({ sourceGroupId, ...item }) => item)
  assert.deepEqual(transferBatches(payload).map(batch => batch.length), [200, 5])
  assert.deepEqual(transferBatches(Array.from({ length: 185 }, () => ({ title: '大型任务', description: '测'.repeat(24_000) }))).map(batch => batch.length), [58, 58, 58, 11])
  board.cards[1].shortUrl = 'https://example.test/c/AAAAAAAA'
  assert.match(adapter('trello').parse(JSON.stringify(board)).errors[0], /卡片链接无效/)
  assert.throws(() => adapter('trello').parse('{"cards":[]}'), /看板导出/)
})

test('ZenTao CSV decodes legacy exports and keeps type and source identity on import', async t => {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-external-task-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new TeamStore(join(root, 'team.json'))
  const { account, token } = await store.authenticate({ type: 'register', name: 'Owner', email: 'import@example.test', password: 'temporary-import-test-password' })
  const org = store.snapshot(token, null).organizationId
  const space = store.snapshot(token, org).spaces[0].id
  const crc = decodeTransferFile(Uint8Array.from(zentaoBugCsv).buffer, 'gb18030')
  assert.throws(() => adapter('zentao').parse(crc), /来源标识/)
  const parse = (input, namespace) => adapter('zentao').parse(input, namespace)
  const bug = parse(crc, '研发禅道')
  assert.equal(bug.source.suggestedType, 'bug')
  assert.deepEqual(bug.items[0], {
    title: '无法保存', description: '点击确认,窗口关闭', status: 'done', priority: 'high', startDate: undefined, dueDate: undefined,
    external: { provider: 'zentao', id: '研发禅道/bug/7' },
  })
  const importing = (items, typeId) => store.command(token, org, { type: 'task.import', spaceId: space, items: items.map(item => ({ ...item, typeId })) })
  assert.throws(() => importing(bug.items, 'removed-type'), /任务类型已不可用/)
  assert.deepEqual(importing(bug.items, 'bug'), { imported: 1, skipped: 0 })
  assert.deepEqual(importing(parse(crc, ' 研发禅道 ').items, 'bug'), { imported: 0, skipped: 1 })
  assert.deepEqual(importing(parse(crc, '另一套禅道').items, 'bug'), { imported: 1, skipped: 0 })
  const task = parse('编号,任务名称,任务状态,预计开始,截止日期\r\n7,准备测试,未开始,2026-11-20,2026-11-22\r\n', '研发禅道')
  assert.deepEqual(importing(task.items, 'task'), { imported: 1, skipped: 0 })
  const story = parse('需求编号,需求名称,当前状态,验收标准\r\n7,记录结果,草稿,团队可查看\r\n', '研发禅道')
  assert.deepEqual(importing(story.items, 'feature'), { imported: 1, skipped: 0 })
  const saved = store.snapshot(token, org).project.tasks
  assert.ok(saved.every(value => value.creatorId === account.id))
  assert.deepEqual(saved.map(({ typeId }) => typeId).sort(), ['bug', 'bug', 'feature', 'task'])
  assert.equal(saved.find(value => value.typeId === 'task').dueDate, '2026-11-22')
  assert.match(saved.find(value => value.typeId === 'feature').description, /团队可查看/)
})
