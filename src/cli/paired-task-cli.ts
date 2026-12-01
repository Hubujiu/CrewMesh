import { fileURLToPath } from 'node:url'
import { Type } from 'typebox'
import { openAgentCli } from '../runtime/agent-cli.js'
import type { RuntimeCrewTool } from '../runtime/crew-file-tool.js'
import type { CliTaskCreateInput, CliTaskScope, MachineTaskCliRequest } from '../shared/cli-tasks.js'

export async function openPairedTaskCli(scope: CliTaskScope, request: (input: MachineTaskCliRequest) => Promise<unknown>, signal: AbortSignal) {
  const create = (input: CliTaskCreateInput) => request({ action: 'create', request: input })
  const entry = fileURLToPath(new URL('./main.js', import.meta.url))
  const broker = await openAgentCli({
    spaces: () => request({ action: 'spaces' }),
    list: (organizationId, spaceId, after) => request({ action: 'list', organizationId, spaceId, after }),
    create,
  }, scope.organizationId, scope.spaceId, entry, signal)

  const tool: RuntimeCrewTool = {
    name: 'create_crewmesh_task',
    description: 'Create a task in the authorized CrewMesh space if the shell cannot reach the local task CLI. Returns task.id, key and link on success.',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: Type.Object({
      title: Type.String({ minLength: 1, maxLength: 200 }),
      description: Type.Optional(Type.String({ maxLength: 24_000 })),
      type: Type.Optional(Type.String({ maxLength: 120 })),
      status: Type.Optional(Type.String({ maxLength: 120 })),
      requestId: Type.Optional(Type.String({ maxLength: 128 })),
    }, { additionalProperties: false }),
    invoke: args => create({ ...args as Omit<CliTaskCreateInput, keyof CliTaskScope>, ...scope }),
  }
  const instructions = [
    'CrewMesh provides built-in task commands for this run. When the user asks to create a task in this app, use the CrewMesh CLI.',
    'PowerShell: & $env:CREWMESH_CLI_NODE $env:CREWMESH_CLI_PATH task create --title "Task title" --output json',
    'POSIX shell: "$CREWMESH_CLI_NODE" "$CREWMESH_CLI_PATH" task create --title "Task title" --output json',
    'Use task create --help for optional arguments, space list to see the authorized space, and task list to read its tasks.',
    'The organization and space are set for this run. If the shell cannot reach the broker, use create_crewmesh_task with the same fields and request ID within that space. Report success only after a result contains a nonempty task.id, then include the returned task key or ID. If creation cannot be verified, report the actual error. Keep credentials private.',
  ].join('\n')
  // Codex strips shell environment names matching *TOKEN* by default.
  const { CREWMESH_TOKEN, ...env } = broker.env
  return { close: broker.close, env: { ...env, CREWMESH_RUN_AUTH: CREWMESH_TOKEN, CREWMESH_CLI_NODE: process.execPath }, instructions, tool }
}
