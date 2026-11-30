import test from 'node:test'
import assert from 'node:assert/strict'
import { claimWithWorkflowPolicy } from '../out/team-server/cli/daemon.js'
import { MachineHttpError } from '../out/team-server/cli/machine.js'

const server = new URL('https://fixture.example.test'), token = 'fixture-token'
const job = workflow => ({ id: 'job', lease: 'lease', agentName: 'Agent', instructions: '', prompt: 'Task', workflow })

test('claim sends fail-closed policy and preserves ordinary jobs', async () => {
  const calls = []
  const request = async (_server, path, data) => { calls.push({ path, data }); return { job: job(false) } }
  assert.equal((await claimWithWorkflowPolicy(server, token, () => undefined, request)).workflow, false)
  assert.deepEqual(calls, [{ path: '/api/machines/runs/claim-with-policy', data: { allowWorkflows: false } }])
})

test('turning workflows off during claim defers lease before execution', async () => {
  let enabled = true
  const calls = []
  const request = async (_server, path, data) => { calls.push({ path, data }); if (path.endsWith('claim-with-policy')) { enabled = false; return { job: job(true) } } return {} }
  assert.equal(await claimWithWorkflowPolicy(server, token, () => enabled, request), null)
  assert.deepEqual(calls, [{ path: '/api/machines/runs/claim-with-policy', data: { allowWorkflows: true } }, { path: '/api/machines/runs/defer', data: { id: 'job', lease: 'lease' } }])
})

test('enabled workflow executes only when explicitly allowed; malformed legacy job rejected', async () => {
  const request = async () => ({ job: job(true) })
  assert.equal((await claimWithWorkflowPolicy(server, token, () => true, request)).workflow, true)
  await assert.rejects(claimWithWorkflowPolicy(server, token, () => true, async () => ({ job: { ...job(true), workflow: undefined } })), /Invalid run job/)
})

test('old endpoint never falls back to unfiltered claim', async () => {
  for (const enabled of [true, false]) {
    const paths = []
    await assert.rejects(claimWithWorkflowPolicy(server, token, () => enabled, async (_server, path) => { paths.push(path); throw new MachineHttpError(404, 'not found') }), /升级团队服务/)
    assert.deepEqual(paths, ['/api/machines/runs/claim-with-policy'])
  }
})

test('package-capable daemon falls back to the policy endpoint on an older team service', async () => {
  const paths = []
  const result = await claimWithWorkflowPolicy(server, token, () => false, async (_server, path, data) => {
    paths.push(path)
    assert.equal(data.allowWorkflows, false)
    if (path.endsWith('claim-with-skill-packages')) throw new MachineHttpError(404, 'not found')
    return { job: job(false) }
  }, true)
  assert.equal(result.workflow, false)
  assert.deepEqual(paths, ['/api/machines/runs/claim-with-skill-packages', '/api/machines/runs/claim-with-policy'])
})

test('failed deferral is not returned for execution', async () => {
  let enabled = true
  await assert.rejects(claimWithWorkflowPolicy(server, token, () => enabled, async (_server, path) => {
    if (path.endsWith('claim-with-policy')) { enabled = false; return { job: job(true) } }
    throw new Error('defer unavailable')
  }), /defer unavailable/)
})
