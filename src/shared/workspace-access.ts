import type { OrganizationBrand } from './organization-brand.js'

export type OrganizationRole = 'owner' | 'admin' | 'member' | 'guest'

export type SpaceRole = 'admin' | 'member' | 'guest'

export type Visibility = 'public' | 'private'

export const localTeamServer = 'http://127.0.0.1:4718'

export function teamServiceOrigin(value: string): string | undefined {
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) return
    return url.origin
  } catch { return undefined }
}

export interface Account {
  instanceOwner?: true
  uiLanguage?: import('./ui-language.js').UiLanguage
  avatarRevision?: string
  id: string
  name: string
  email?: string
  bio: string
}

export type OrganizationDefaultLanguage = 'zh-CN' | 'en'

export interface Organization {
  id: string
  name: string
  description: string
  role: OrganizationRole
  defaultLanguage?: OrganizationDefaultLanguage
  brand?: OrganizationBrand
}

export interface Member {
  bio?: string
  avatarRevision?: string
  id: string
  name: string
  role: OrganizationRole
  joinedAt?: number
  email?: string
}

export class AuthenticationError extends Error {}
