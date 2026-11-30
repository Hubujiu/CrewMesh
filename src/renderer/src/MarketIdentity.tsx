import { useState } from 'react'
import { BarChart3, BookMarked, Bot, Boxes, Briefcase, CodeXml, Compass, Layers, Megaphone, Palette, PenLine, Shield, UsersRound, Workflow } from './ui-kit/icons'
import type { SolarIcon } from './ui-kit/icons'
import type { SkillHubEntry } from '../../shared/ecosystem'
import './market-identity.css'

const categories: Record<string, readonly [SolarIcon, string]> = {
  'office-efficiency': [Briefcase, 'blue'], 'knowledge-management': [BookMarked, 'teal'],
  'dev-programming': [CodeXml, 'indigo'], 'content-creation': [PenLine, 'rose'],
  'data-analysis': [BarChart3, 'teal'], 'design-media': [Palette, 'violet'],
  'ai-agent': [Bot, 'indigo'], 'business-ops': [Workflow, 'amber'], education: [BookMarked, 'blue'],
  professional: [Briefcase, 'teal'], 'it-ops-security': [Shield, 'indigo'],
  '开发': [CodeXml, 'indigo'], '协作': [UsersRound, 'teal'], '数据分析': [BarChart3, 'teal'],
  '产品设计': [Palette, 'violet'], '内容创作': [PenLine, 'rose'], '知识管理': [BookMarked, 'blue'],
  '营销增长': [Megaphone, 'amber'], '项目质量': [Shield, 'indigo'], '运营管理': [Workflow, 'amber'],
  Engineering: [CodeXml, 'indigo'], Design: [Palette, 'violet'], Product: [Layers, 'blue'],
  Sales: [BarChart3, 'teal'], Marketing: [Megaphone, 'amber'], 'Recruiting & People': [UsersRound, 'rose'],
  Operations: [Workflow, 'teal'], 'Customer Success': [UsersRound, 'blue'], Personal: [Compass, 'violet'],
}

export function categoryVisual(category: string) {
  return categories[category] ?? [Boxes, 'slate'] as const
}

export function MarketIdentity({ category, entry, small }: { category: string; entry?: SkillHubEntry; small?: boolean }) {
  const [loaded, setLoaded] = useState<string>()
  const [Icon, tone] = categoryVisual(category)
  const url = entry?.iconUrl
  return <span className="market-identity" data-tone={tone} data-small={small || undefined} aria-hidden="true">
    {(!url || loaded !== url) && <Icon size={small ? 14 : 21} />}
    {url && <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      data-loaded={loaded === url || undefined} onLoad={() => setLoaded(url)} onError={() => setLoaded(undefined)} />}
  </span>
}
