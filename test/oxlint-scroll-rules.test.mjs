import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const oxlintBin = resolve(process.cwd(), 'node_modules', 'oxlint', 'bin', 'oxlint')
const configPath = resolve(process.cwd(), '.oxlintrc.json')

function runOxlint(targets) {
  try {
    const stdout = execFileSync(process.execPath, [oxlintBin, '-c', configPath, ...targets], {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, output: stdout }
  } catch (error) {
    return {
      ok: false,
      output: `${error.stdout ?? ''}\n${error.stderr ?? ''}`,
    }
  }
}

test('oxlint scroll rules pass cleanly on src/', () => {
  const result = runOxlint(['src'])
  assert.equal(result.ok, true, `Expected oxlint to pass on src/, got:\n${result.output}`)
})

test('oxlint rejects vertical scrollbar, horizontal scrollbar, and disabled edge-fade/arrows violations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-oxlint-scroll-'))
  try {
    const badCss = join(dir, 'bad.css')
    writeFileSync(badCss, [
      '.a { scrollbar-width: thin; scrollbar-gutter: stable; }',
      '.b::-webkit-scrollbar { width: 6px; height: 6px; }',
      '.b::-webkit-scrollbar-thumb { background: gray; }',
      '.c { overflow-x: scroll; overflow-y: scroll; }',
      '[data-scroll-fade-x="right"] { mask-image: none; }',
      '.scroll-x-arrow { display: none; }',
    ].join('\n'))

    const badTsx = join(dir, 'bad.tsx')
    writeFileSync(badTsx, [
      "import './bad.css'",
      'export function Bad(el: HTMLElement) {',
      "  el.setAttribute('data-scrollbar-hover', 'true')",
      "  return <div style={{ overflowX: 'scroll', overflowY: 'scroll', scrollbarWidth: 'thin', maskImage: 'none' }} />",
      '}',
    ].join('\n'))

    const result = runOxlint([badTsx])
    assert.equal(result.ok, false, 'Expected oxlint to reject forbidden scrollbars and disabled edge fades/arrows')
    assert.match(result.output, /crewmesh-scroll\(no-vertical-scrollbar\)/)
    assert.match(result.output, /crewmesh-scroll\(no-horizontal-scrollbar\)/)
    assert.match(result.output, /crewmesh-scroll\(require-horizontal-edge-fade-arrows\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
