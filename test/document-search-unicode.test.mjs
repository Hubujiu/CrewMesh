import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('document content search normalizes text, preserves original excerpts and respects current access', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-unicode-search-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.snapshot(owner.token, org).spaces[0].id
  const command = (actor, input) => store.command(actor.token, org, input)
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invite.code })
  const create = (title, content, spaceId = space) => command(owner, { type: 'document.create', spaceId, title, format: 'text', content }).id
  const fullwidth = create('Width', '前文 ＡＢＣ 后文')
  const decomposed = create('Accent', '前文 Cafe\u0301 后文')
  const expanding = create('Expansion', '😀'.repeat(80) + 'İstanbul needle' + '👩‍💻'.repeat(80))
  const privateSpace = command(owner, { type: 'space.create', name: 'Private', key: 'PRIV', description: '', visibility: 'private' }).id
  create('Private secret', '前文 ＡＢＣ 私人内容', privateSpace)
  const search = (actor, query) => command(actor, { type: 'document.search', query }).documentSearch.items
  const width = search(member, 'abc')
  assert.deepEqual(width.map(item => item.id), [fullwidth])
  assert.equal(width[0].excerpt, '前文 ＡＢＣ 后文')
  assert.equal(search(member, 'CAFÉ')[0].id, decomposed)
  assert.ok(search(member, 'CAFÉ')[0].excerpt.includes('Cafe\u0301'))
  const excerpt = search(member, 'needle').find(item => item.id === expanding).excerpt
  assert.ok(excerpt.includes('İstanbul needle'))
  assert.ok(!/[\uD800-\uDBFF]$/.test(excerpt) && !/^[\uDC00-\uDFFF]/.test(excerpt))
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: null })
  assert.deepEqual(search(member, 'abc'), [])
  assert.equal(search(owner, 'abc').length, 2)
})
