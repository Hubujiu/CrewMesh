export const slackTaskCommandPath = '/integrations/slack/commands'
export const maxSlackTaskCommandBytes = 16 * 1024

export const slackTaskCommandExamples = [
  '/crewmesh list SPACE [关键词]',
  '/crewmesh show TASK-123',
  '/crewmesh new SPACE 任务标题',
  '/crewmesh title TASK-123 新标题',
  '/crewmesh status TASK-123 [状态]',
] as const

export const slackTaskHelp = [
  'CrewMesh 任务助手',
  'SPACE 是空间编号，TASK-123 是任务编号。省略状态时会显示可用选项。',
  ...slackTaskCommandExamples,
].join('\n')

export type SlackTaskAction =
  | { kind: 'help' }
  | { kind: 'invalid' }
  | { kind: 'list'; spaceKey: string; query?: string }
  | { kind: 'show'; taskKey: string }
  | { kind: 'create'; spaceKey: string; title: string }
  | { kind: 'rename'; taskKey: string; title: string }
  | { kind: 'status'; taskKey: string; status?: string }

export interface SlackTaskInvocation {
  workspaceId: string
  userId: string
  triggerId: string
  action: SlackTaskAction
}

export interface SlackTaskActionResult {
  text: string
  task?: { id: string; organizationId: string; key: string }
}
