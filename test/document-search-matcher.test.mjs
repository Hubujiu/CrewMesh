import assert from 'node:assert/strict'
import test from 'node:test'
import { createSearchMatcher, searchExcerpt } from '../out/team-server/shared/document-search.js'

test('document search projects Unicode matches onto original grapheme boundaries', () => {
  for (const [query, value, expected] of [
    ['abc', '前面 ＡＢＣ 后面', ['ＡＢＣ']],
    ['CAFÉ', 'A Cafe\u0301 B café C', ['Cafe\u0301', 'café']],
    ['needle', 'İ'.repeat(35) + 'needle!', ['needle']],
    ['f', 'pre ﬃ after', ['ﬃ', 'f']],
    ['가', '보기 ㄱㅏ 끝', ['ㄱㅏ']],
    ['👩', '🙂 👩‍💻 done', ['👩‍💻']],
    ['οσ', 'ΟΣ ος', ['ΟΣ', 'ος']],
  ]) {
    const matcher = createSearchMatcher(query)
    const ranges = matcher.ranges(value)
    assert.equal(matcher.matches(value), true, query)
    assert.deepEqual(matcher.range(value), ranges[0], query)
    assert.deepEqual(ranges.map(({ start, end }) => value.slice(start, end)), expected, query)
  }
  assert.equal(createSearchMatcher(' ').range('content'), undefined)
})

test('search excerpts keep nearby original graphemes and exact interior whitespace', () => {
  const value = '👩‍💻'.repeat(40) + '（Ａ  Ｂ）' + '🙂'.repeat(80)
  const matcher = createSearchMatcher('A  B')
  const excerpt = searchExcerpt(value, matcher.range(value))
  const match = matcher.range(excerpt)
  assert.equal(excerpt.slice(match.start, match.end), 'Ａ  Ｂ')
  assert.match(excerpt, /^…(?:👩‍💻)+（Ａ  Ｂ）(?:🙂)+…$/u)
})
