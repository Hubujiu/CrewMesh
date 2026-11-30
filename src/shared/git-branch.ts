export const branchFormats = [
  'username/identifier-title',
  'username/identifier',
  'username-identifier-title',
  'username-identifier',
  'identifier-title',
  'title-identifier',
  'identifier',
  'feature/identifier-title',
  'feature/identifier',
] as const

export type GitBranchFormat = typeof branchFormats[number]

/** Generate a Git-safe branch name from a task, without shell command syntax. */
export function formatBranchName(format: GitBranchFormat | undefined, values: { username: string; identifier: string; title: string }): string {
  const slug = (value: string, fallback: string, max: number) => value.normalize('NFKC')
    .trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '') || fallback
  const username = slug(values.username.toLowerCase(), 'user', 40)
  const identifier = slug(values.identifier, 'task', 80)
  const title = slug(values.title.toLowerCase(), 'task', 80)
  switch (format) {
    case 'username/identifier': return `${username}/${identifier}`
    case 'username-identifier-title': return `${username}-${identifier}-${title}`
    case 'username-identifier': return `${username}-${identifier}`
    case 'identifier-title': return `${identifier}-${title}`
    case 'title-identifier': return `${title}-${identifier}`
    case 'identifier': return identifier
    case 'feature/identifier-title': return `feature/${identifier}-${title}`
    case 'feature/identifier': return `feature/${identifier}`
    default: return `${username}/${identifier}-${title}`
  }
}
