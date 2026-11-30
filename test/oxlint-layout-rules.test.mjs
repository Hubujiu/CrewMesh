import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const rule = 'crewmesh-layout(no-async-layout-controls)'
const oxlint = resolve('node_modules/oxlint/bin/oxlint')
const config = resolve('.oxlintrc.json')

function check(code) {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-layout-'))
  try {
    const file = join(dir, 'sample.tsx')
    writeFileSync(file, code)
    const result = spawnSync(process.execPath, [oxlint, '-c', config, '--format', 'json', file], { encoding: 'utf8' })
    assert.ok(result.status === 0 || result.status === 1, result.stderr)
    const { diagnostics } = JSON.parse(result.stdout)
    return diagnostics.filter(item => item.code === rule)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('lint rejects delayed controls and a delayed runtime trigger label', () => {
  const warnings = check(`
    import { useCallback, useEffect, useState } from 'react'

    export function Settings({ api }: Props) {
      const [device, setDevice] = useState<Device>()
      const load = useCallback(async () => setDevice(await api.device()), [api])
      useEffect(() => { void load() }, [load])
      const canRestart = device?.online
      return <section>{canRestart && <Button>Restart</Button>}</section>
    }

    export function HiddenControls({ api }: Props) {
      const [device, setDevice] = useState<Device>()
      useEffect(() => { void api.device().then(setDevice) }, [api])
      if (!device) return null
      return <Button>Restart</Button>
    }

    export function Composer({ api, selected }: Props) {
      const [localId, setLocalId] = useState<string>()
      useEffect(() => { void api.status().then(value => setLocalId(value.id)) }, [api])
      const label = localId === selected.id ? 'Local machine' : selected.name
      return <RuntimeMachinePicker machineLabel={label} />
    }
  `)
  assert.equal(warnings.length, 3, JSON.stringify(warnings))
})

test('lint allows disabled controls, reserved placeholders and user-triggered dialogs', () => {
  const warnings = check(`
    import { useEffect, useState } from 'react'

    export function Settings({ api }: Props) {
      const [device, setDevice] = useState<Device>()
      const [details, setDetails] = useState(false)
      useEffect(() => { void api.device().then(setDevice) }, [api])
      return <section>
        <Button disabled={!device} onClick={() => setDetails(true)}>Details</Button>
        <div className="settings-control-slot">
          {device ? <Button>Restart</Button> : <Button disabled>Restart</Button>}
        </div>
        {details && device && <Modal><Button>Close</Button></Modal>}
      </section>
    }
  `)
  assert.deepEqual(warnings, [])
})

test('lint distinguishes a synchronous property from an async variable with the same name', () => {
  const warnings = check(`
    import { useEffect, useState } from 'react'

    export function Directory({ api, query }: Props) {
      const [page, setPage] = useState<Page>()
      useEffect(() => { void api.load(query).then(setPage) }, [api, query])
      return <section>
        {query.page === 1 && <Button>First-page action</Button>}
        {page?.hasNext && <Button>Next page</Button>}
      </section>
    }
  `)
  assert.equal(warnings.length, 1, JSON.stringify(warnings))
  assert.equal(warnings[0].labels[0].span.line, 9)
})
