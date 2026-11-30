import assert from 'node:assert/strict'
import test from 'node:test'
import { sortMarketEntries } from '../src/renderer/src/market-browse.ts'

test('market sort uses real catalog fields without modifying catalog order', () => {
  const entries = [{ name: 'Zeta', category: '协作' }, { name: 'Alpha', category: '开发' }, { name: 'Beta', category: '开发' }]
  assert.deepEqual(sortMarketEntries(entries, 'catalog').map(item => item.name), ['Zeta', 'Alpha', 'Beta'])
  assert.deepEqual(sortMarketEntries(entries, 'name-asc').map(item => item.name), ['Alpha', 'Beta', 'Zeta'])
  assert.deepEqual(sortMarketEntries(entries, 'name-desc').map(item => item.name), ['Zeta', 'Beta', 'Alpha'])
  const groups = sortMarketEntries(entries, 'category')
  assert.equal(groups.filter(item => item.category === '开发').length, 2)
  assert.equal(Math.abs(groups.findIndex(item => item.name === 'Alpha') - groups.findIndex(item => item.name === 'Beta')), 1)
  assert.deepEqual(entries.map(item => item.name), ['Zeta', 'Alpha', 'Beta'])
})
