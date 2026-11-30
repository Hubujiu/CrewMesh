import type { GitAuthorSettings } from '../../shared/assistant'
import { emptyGitAuthor } from '../../shared/git-author'

export interface RegisteredRepository { id: string; label: string; path: string; spaceId: string }
export interface GitRegistry {
  version: 1
  repositories: RegisteredRepository[]
  globalAuthor: GitAuthorSettings
  spaceAuthors: Record<string, GitAuthorSettings>
}

export function gitRegistryKey(account: string, organization: string): string {
  return `crewmesh.gitRegistry.v1.${encodeURIComponent(account)}.${encodeURIComponent(organization)}`
}

function storedRegistry(key: string): Partial<GitRegistry> | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') }
  catch { return null }
}

function repositories(value: unknown): RegisteredRepository[] {
  if (!Array.isArray(value)) return []
  return value.filter(item => item && typeof item.id === 'string' && typeof item.label === 'string'
    && typeof item.path === 'string' && typeof item.spaceId === 'string')
}

// Older picker data can contain repository rows without the settings version or author fields.
export function repositoriesForSpace(account: string | undefined, organization: string | null, spaceId: string) {
  if (!account || !organization) return []
  const registry = storedRegistry(gitRegistryKey(account, organization))
  return repositories(registry?.repositories).filter(item => item.spaceId === spaceId)
}

function readAuthor(input: unknown): GitAuthorSettings {
  const value = input && typeof input === 'object' ? input as Partial<GitAuthorSettings> : {}
  return {
    name: typeof value.name === 'string' ? value.name : '',
    email: typeof value.email === 'string' ? value.email : '',
    coauthor: typeof value.coauthor === 'string' ? value.coauthor : '',
  }
}

export function readGitRegistry(key: string): GitRegistry {
  const value = storedRegistry(key)
  if (value?.version !== 1 || !Array.isArray(value.repositories)) {
    return { version: 1, repositories: [], globalAuthor: emptyGitAuthor(), spaceAuthors: {} }
  }
  const spaceAuthors: Record<string, GitAuthorSettings> = {}
  if (value.spaceAuthors && typeof value.spaceAuthors === 'object') {
    for (const [id, author] of Object.entries(value.spaceAuthors)) spaceAuthors[id] = readAuthor(author)
  }
  return { version: 1, repositories: repositories(value.repositories), globalAuthor: readAuthor(value.globalAuthor), spaceAuthors }
}

export function saveGitRegistry(key: string, value: GitRegistry): void {
  localStorage.setItem(key, JSON.stringify(value))
}
