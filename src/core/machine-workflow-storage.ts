import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { validateLocalRunPolicy } from '../shared/local-run-policy.js'
import type { LocalRunPolicy } from '../shared/local-run-policy.js'
import { machineDataDirectory } from './machine-proxy-storage.js'

function policyPath(): string { return join(machineDataDirectory(), 'run-policy.json') }

export interface MachineRunPolicyStorage {
  read(): LocalRunPolicy | undefined
  write(policy: LocalRunPolicy): void
}

export function readMachineRunPolicy(): LocalRunPolicy | undefined {
  let raw: string
  try { raw = readFileSync(policyPath(), 'utf8') }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
  return validateLocalRunPolicy(JSON.parse(raw))
}

export function readMachineWorkflowPolicy(): boolean | undefined {
  try { return readMachineRunPolicy()?.allowWorkflows }
  catch { return false }
}

export function writeMachineRunPolicy(policy: LocalRunPolicy): void {
  const path = policyPath()
  const temporary = `${path}.${randomUUID()}.tmp`
  mkdirSync(dirname(path), { recursive: true })
  try {
    writeFileSync(temporary, JSON.stringify(policy), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  } finally { rmSync(temporary, { force: true }) }
}

export const machineRunPolicyStorage: MachineRunPolicyStorage = { read: readMachineRunPolicy, write: writeMachineRunPolicy }
