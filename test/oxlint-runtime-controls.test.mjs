import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

function diagnostics(files) {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-runtime-lint-'))
  try {
    const renderer = join(root, 'src', 'renderer', 'src')
    mkdirSync(renderer, { recursive: true })
    const paths = Object.entries(files).map(([name, source]) => {
      const path = join(renderer, name)
      writeFileSync(path, source)
      return path
    })
    const result = spawnSync(process.execPath, [resolve('node_modules/oxlint/bin/oxlint'), '-c', resolve('.oxlintrc.json'), '--format', 'json', ...paths], { encoding: 'utf8' })
    assert.ok(result.status === 0 || result.status === 1, result.stderr)
    return JSON.parse(result.stdout).diagnostics.filter(item => item.code === 'crewmesh-runtime(reuse-conversation-runtime-controls)')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('lint rejects a duplicated paired toolbar in the shared module or a composer caller', () => {
  const warnings = diagnostics({
    'RuntimeControls.tsx': `
      function PermissionControl() { return <Button className="permissions-anchor" /> }
      function PairedControls() { return <>
        <Button className="icon-button permissions-anchor" />
        <Button className="composer-folder workspace-anchor" />
        <Combobox label="Choose model" />
      </> }
    `,
    'OtherComposer.tsx': `function OtherComposer() { return <div className="composer-toolbar">
      <Button aria-label={t('权限模式', 'Permission mode')} />
    </div> }`,
  })
  assert.equal(warnings.length, 4, JSON.stringify(warnings))
})

test('lint accepts shared components and flags a duplicate trigger within the canonical component', () => {
  const files = {
    'RuntimeControls.tsx': `
      function WorkspaceButton() { return <Button className="workspace-anchor" /> }
      function PermissionControl() { return <Button className="permissions-anchor" /> }
      function CodexModelControl() { return <Button className="model-anchor" /> }
      function RuntimeControls() { return <><WorkspaceButton /><PermissionControl /><CodexModelControl />
        <Combobox className="model-anchor" />
      </> }
    `,
    'OtherComposer.tsx': `function OtherComposer() { return <div className="composer-toolbar"><RuntimeControls /></div> }`,
  }
  assert.deepEqual(diagnostics(files), [])
  files['RuntimeControls.tsx'] = files['RuntimeControls.tsx'].replace('<Button className="permissions-anchor" />',
    '<><Button className="permissions-anchor" /><Button className="permissions-anchor" /></>')
  assert.equal(diagnostics(files).length, 1)
})
