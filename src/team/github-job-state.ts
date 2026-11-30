import type { GitHubIssueRule } from '../shared/github-tasks.js'
import type { GitHubAuthor } from './github-user-state.js'

export interface StoredIssueRule extends GitHubIssueRule {
  ownerId: string
  startsAt: number
}

export type GitHubIssueFields = { title?: boolean; body?: boolean; state?: boolean; assignee?: boolean }

type JobRequest = { teamId: string; repository: string } & (
  | { kind: 'history'; ruleId: string; page: number }
  | { kind: 'export'; ruleId: string; taskId: string; revision: number; nonce: string; recoverySince?: number; fields: GitHubIssueFields; author?: GitHubAuthor }
  | { kind: 'comment'; ruleId: string; taskId: string; commentId: string; author: GitHubAuthor }
  | { kind: 'backlink'; target: 'issue' | 'pull_request'; taskId: string; number: number }
)

export type GitHubJob = JobRequest & { key: string; attempts: number; after: number }

export function queueGitHubJob(jobs: GitHubJob[], request: JobRequest) {
  const suffix = request.kind === 'history' ? request.ruleId : request.kind === 'export' ? `${request.ruleId}:${request.taskId}`
    : request.kind === 'comment' ? `${request.ruleId}:${request.commentId}`
    : `${request.target}:${request.number}:${request.taskId}`
  const key = `${request.teamId}:${request.repository}:${request.kind}:${suffix}`
  const current = jobs.find(job => job.key === key)
  if (current?.kind === 'export' && request.kind === 'export' && current.revision < request.revision) {
    current.revision = request.revision
    current.after = Date.now()
    current.attempts = 0
    current.fields = { ...current.fields, ...Object.fromEntries(Object.entries(request.fields).filter(([, changed]) => changed)) }
  }
  if (!current) jobs.push({ ...request, key, attempts: 0, after: Date.now() })
}

export function integrationOrigin(value: string | undefined): string | undefined {
  try {
    const url = new URL(value ?? '')
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch { /* Misconfigured origins disable backlink posting. */ }
  return undefined
}
