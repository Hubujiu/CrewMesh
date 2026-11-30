export const organizationIcons = ['building', 'layers', 'sparkles', 'globe', 'rocket', 'briefcase', 'leaf', 'code'] as const
export type OrganizationIcon = typeof organizationIcons[number]

export const organizationColors = ['blue', 'purple', 'teal', 'green', 'orange', 'rose', 'slate'] as const
export type OrganizationColor = typeof organizationColors[number]

export interface OrganizationBrand {
  icon: OrganizationIcon
  color: OrganizationColor
  slug?: string
  revision: number
}

const reserved = new Set(['device-team', 'organization', 'organizations', 'api', 'admin', 'settings', 'login', 'logout', 'register', 'join', 'invite', 'new', 'create', 'null', 'undefined', 'by-slug'])

/** Validate the canonical representation; normalization belongs at the input boundary. */
export function organizationSlug(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length < 3 || value.length > 40 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || reserved.has(value) ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) return
  return value
}
