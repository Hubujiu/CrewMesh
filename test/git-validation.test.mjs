import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { findGitRoot } from '../src/main/git-validation.ts'

test('resolves an actual repository root and rejects non-repositories', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'crewmesh-git-'))
  try {
    const repo = join(parent, 'repository with spaces')
    const child = join(repo, 'nested')
    await mkdir(child, { recursive: true })
    execFileSync('git', ['init', '--quiet', repo], { windowsHide: true })
    assert.equal(await findGitRoot(child), await realpath(repo))
    await assert.rejects(findGitRoot(parent), /Git 工作区/)
    await assert.rejects(findGitRoot(join(parent, 'missing')), /不存在或无法访问/)
  } finally { await rm(parent, { recursive: true, force: true }) }
})
