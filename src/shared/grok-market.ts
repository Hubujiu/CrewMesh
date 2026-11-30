import type { AgentAvatar } from './assistant.js'
import type { SpaceSkillInput } from './ecosystem.js'

export type { GrokTemplateSource, GrokUpdateMode } from './assistant.js'

export interface GrokAvatar {
  shape: string
  color: string
}

export interface GrokListing {
  slug: string
  name: string
  description: string
  creator: string
  categories: string[]
  updatedAt: string
  avatar?: GrokAvatar
}

export interface GrokCatalog {
  listings: GrokListing[]
  categories: string[]
}

export interface GrokTemplatePreview {
  listing: GrokListing
  template: {
    id: string
    name: string
    description: string
    avatar: AgentAvatar
    instructions: string
    role: string
  }
  version: string
  skills: SpaceSkillInput[]
  routines: { name: string; content: string }[]
  plugins: string[]
  omittedSkills: string[]
}

export function grokListingUrl(slug: string): string {
  return `https://x.ai/bot/marketplace/bots/${encodeURIComponent(slug)}`
}

export function grokListingSlug(url: string): string | undefined {
  return /^https:\/\/x\.ai\/bot\/marketplace\/bots\/([a-z0-9][a-z0-9-]{0,119})\/?(?:[?#].*)?$/.exec(url.trim())?.[1]
}
