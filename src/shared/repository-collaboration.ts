import type { AgentIdentity, RuntimeId, Turn, RepositoryTranscriptMessage } from './assistant.js'

export interface RepositorySession {
  id: string
  title: string
  task?: string
  runtime: RuntimeId
  state: 'working' | 'waiting' | 'idle' | 'paused' | 'offline'
  cwd: string
  base: string
  head?: string
  dependsOn?: RepositoryCheckpoint
  updatedAt: number
  intents: RepositoryIntent[]
  changes: RepositoryChange[]
  coverage: 'pending' | 'current' | 'partial' | 'unavailable'
}

export interface RepositoryCheckpoint { conversationId: string; commit: string }

export interface RepositoryIntent {
  kind: 'path' | 'symbol' | 'api' | 'field'
  resource: string
  action: 'read' | 'write' | 'remove' | 'provide' | 'consume'
  path?: string
  line?: number
}

export interface RepositoryChange {
  path: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  committed: boolean
  attribution: 'existing' | 'worktree' | 'shared'
  tool?: string
}

export interface RepositoryEvidence {
  sessionId: string
  path?: string
  line?: number
  detail: string
}

export interface RepositoryFinding {
  id: string
  kind: 'intent' | 'file' | 'contract'
  resource: string
  first: RepositoryEvidence
  second: RepositoryEvidence
}

export interface RepositoryMessage {
  id: string
  cursor: number
  from: string
  to: string
  text: string
  createdAt: number
  state: 'queued' | 'unconfirmed' | 'delivered' | 'acknowledged' | 'replied'
  replyTo?: string
  findingId?: string
  agreement?: string
  agent?: AgentIdentity
}

export function repositoryTimeline(turns: readonly Turn[], incoming: readonly RepositoryTranscriptMessage[] = []) {
  const messages = incoming.toSorted((left, right) => left.createdAt - right.createdAt)
  const timeline: ({ kind: 'turn'; turn: Turn; index: number } | { kind: 'peer'; message: RepositoryTranscriptMessage })[] = []
  let next = 0
  for (const [index, turn] of turns.entries()) {
    const started = turn.execution?.startedAt ?? -Infinity
    while (next < messages.length && messages[next].createdAt <= started) timeline.push({ kind: 'peer', message: messages[next++] })
    timeline.push({ kind: 'turn', turn, index })
  }
  for (const message of messages.slice(next)) timeline.push({ kind: 'peer', message })
  return timeline
}

export interface RepositoryCheckInput {
  peers: string[]
  target?: string
  executable: string
  args: string[]
}

export interface RepositoryCheckGroup {
  sessions: string[]
  tree?: string
  state: 'passed' | 'failed' | 'conflict' | 'error'
  output?: string
  exitCode?: number
  repeated?: boolean
}

export interface RepositoryCheckResult {
  target: string
  snapshots: { sessionId: string; head: string; tree: string; index: string }[]
  check: RepositoryCheckInput
  state: 'passed' | 'baseline-failure' | 'individual-failure' | 'combination-failure' | 'text-conflict' | 'inconclusive'
  groups: RepositoryCheckGroup[]
  checkedAt: number
  stale: boolean
}

export interface RepositoryCollaborationView {
  self: RepositorySession
  peers: RepositorySession[]
  findings: RepositoryFinding[]
  messages: RepositoryMessage[]
  autoDeliver: boolean
  checks: RepositoryCheckResult[]
  target?: string
}
