import type { Visibility } from '../../shared/workspace-access'
import { Globe2, Lock } from './ui-kit/icons'
import type { OrganizationIcon } from '../../shared/organization-brand'
import { organizationMarkIcons } from './OrganizationMark'

export function SpaceMark({ icon, visibility, size = 15 }: { icon?: OrganizationIcon; visibility: Visibility; size?: number }) {
  const Icon = icon ? organizationMarkIcons[icon] : visibility === 'private' ? Lock : Globe2
  return <Icon size={size} aria-hidden />
}
