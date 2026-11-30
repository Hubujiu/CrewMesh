import { BriefcaseBusiness, Building2, Code2, Globe2, Layers3, Leaf, Rocket, Sparkles } from './ui-kit/icons'
import type { ComponentType } from 'react'
import type { OrganizationBrand } from '../../shared/organization-brand'
import './OrganizationMark.css'

export type OrganizationMarkBrand = Pick<OrganizationBrand, 'icon' | 'color'>
export const organizationMarkIcons: Record<OrganizationMarkBrand['icon'], ComponentType<{ size?: number; 'aria-hidden'?: boolean }>> = { building: Building2, layers: Layers3, sparkles: Sparkles, globe: Globe2, rocket: Rocket, briefcase: BriefcaseBusiness, leaf: Leaf, code: Code2 }
export function OrganizationMark({ brand }: { brand?: OrganizationMarkBrand }) {
  const Icon = organizationMarkIcons[brand?.icon ?? 'building'] ?? Building2
  return <span className="organization-mark" data-color={brand?.color ?? 'blue'}><Icon size={15} aria-hidden /></span>
}
