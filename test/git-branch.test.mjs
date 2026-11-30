import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { branchFormats, formatBranchName } from '../src/shared/git-branch.ts'

test('formats all nine branch patterns', () => {
  const values = { username: 'Alice', identifier: 'ABC-123', title: 'Fix the bug' }
  assert.deepEqual(branchFormats.map(format => formatBranchName(format, values)), [
    'alice/ABC-123-fix-the-bug', 'alice/ABC-123', 'alice-ABC-123-fix-the-bug',
    'alice-ABC-123', 'ABC-123-fix-the-bug', 'fix-the-bug-ABC-123', 'ABC-123',
    'feature/ABC-123-fix-the-bug', 'feature/ABC-123',
  ])
})

test('normalizes unsafe or empty input into valid Git branch names', () => {
  for (const values of [
    { username: ' /...@{', identifier: '../bad.lock', title: ' 你好 / fix: bug? * [x] ' },
    { username: ' ', identifier: ' ', title: ' ' },
    { username: '用户', identifier: '项目-12', title: '修复问题' },
  ]) for (const format of branchFormats) {
    const branch = formatBranchName(format, values)
    assert.doesNotThrow(() => execFileSync('git', ['check-ref-format', '--branch', branch], { stdio: 'pipe' }))
    assert.doesNotMatch(branch, /[\s~^:?*\[\\]/u)
  }
})
