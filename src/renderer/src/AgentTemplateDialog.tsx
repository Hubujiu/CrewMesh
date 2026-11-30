import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { GrokAvatar, GrokTemplatePreview } from '../../shared/grok-market'
import avatarShapes from './grok-bot-avatar-shapes.json'
import { AgentIcon } from './AgentIdentity'
import { Button } from './ui-kit/Button'
import { Dialog, DialogTitle } from './ui-kit/Dialog'
import { ArrowLeft, X } from './ui-kit/icons'
import { Checkbox } from './ui-kit/Checkbox'
import { useUiLanguage } from './ui-language'
import './agent-template-market.css'

// Public marketplace avatar colors and silhouettes, keyed by the catalog's defaultAvatar fields.
const avatarColors = {
  black: ['#000000', '#FFFFFF'],
  blue: ['#2A92FE', '#0E74E0'],
  brown: ['#A27952', '#855C36'],
  cyan: ['#1CC3B0', '#00A592'],
  gray: ['#959595', '#777777'],
  green: ['#00C972', '#009957'],
  magenta: ['#FF5EB1', '#E02A88'],
  orange: ['#FF781C', '#FF6700'],
  red: ['#FF3E51', '#E02135'],
  violet: ['#A97EFE', '#804EE0'],
  yellow: ['#FFAF38', '#FF9800'],
}

export function GrokBotAvatar({ avatar, fallback = null }: { avatar?: GrokAvatar; fallback?: ReactNode }) {
  if (!avatar || !Object.hasOwn(avatarShapes, avatar.shape) || !Object.hasOwn(avatarColors, avatar.color)) return fallback
  const paths = avatarShapes[avatar.shape as keyof typeof avatarShapes]
  const [light, dark] = avatarColors[avatar.color as keyof typeof avatarColors]
  const style = { '--grok-avatar-light': light, '--grok-avatar-dark': dark } as CSSProperties
  return <svg className="grok-bot-avatar" viewBox="-2 -2 104 104" style={style} aria-hidden="true">
    <path d={paths.join(' ')} fillRule="evenodd" />
  </svg>
}

export function AgentTemplateSkills({ skills, selection }: {
  skills: GrokTemplatePreview['skills']
  selection?: { indices: ReadonlySet<number>; toggle: (index: number, checked: boolean) => void; disabled: boolean }
}) {
  return <section aria-label="内置技能">
    <h3>内置技能 {!selection && <span>{skills.length}</span>}</h3>
    {skills.length ? <ul className="agent-template-skills" data-selectable={!!selection || undefined}>
      {skills.map((skill, index) => <li key={index}>
        {selection && <Checkbox type="button" size="sm" className="agent-template-skill-checkbox" aria-label={`安装 ${skill.name}`}
          checked={selection.indices.has(index)} disabled={selection.disabled}
          onCheckedChange={checked => selection.toggle(index, checked === true)} />}
        <div><div>{skill.name}</div>{skill.description && <p>{skill.description}</p>}</div>
      </li>)}
    </ul> : <p className="team-muted">该模板没有可导入的技能。</p>}
  </section>
}

export function AgentTemplateDialog({ title, preview, onClose, onBack, children, footer, pending = false }: {
  title: string; preview?: GrokTemplatePreview; onClose: () => void; onBack?: () => void
  children: ReactNode; footer?: ReactNode; pending?: boolean
}) {
  const { t } = useUiLanguage()
  const { listing, template, skills } = preview ?? {}
  const creating = !!onBack
  const body = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const updatedAt = listing?.updatedAt ? new Date(Number(listing.updatedAt)) : undefined
  const date = updatedAt && !Number.isNaN(updatedAt.getTime()) ? updatedAt : undefined

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
    heading.current?.focus({ preventScroll: true })
  }, [creating])

  return <Dialog title={title} onClose={onBack ?? onClose} className="modal agent-template-dialog">
    <div className="agent-template-panel" data-dialog-size-content data-creating={creating || undefined}>
      {creating && <header className="agent-template-create-heading">
        <Button type="button" className="icon-button" aria-label="返回模板" disabled={pending} onClick={onBack}><ArrowLeft size={16} /></Button>
        <div>
          <DialogTitle asChild><h2 ref={heading} tabIndex={-1} data-initial-focus>{title}</h2></DialogTitle>
          <p>{listing?.name}</p>
        </div>
      </header>}
      <Button type="button" className="icon-button modal-close-button agent-template-close" disabled={pending}
        onClick={onClose} aria-label={t('关闭', 'Close')}><X size={16} /></Button>
      <div ref={body} className="agent-template-dialog-body">
        {!creating && <header className="agent-template-detail-heading">
          {listing && template && <GrokBotAvatar avatar={listing.avatar}
            fallback={<AgentIcon agent={{ id: listing.slug, name: title, avatar: template.avatar }} size={26} />} />}
          <div>
            <DialogTitle asChild><h2 ref={heading} tabIndex={-1} data-initial-focus>{title}</h2></DialogTitle>
            {(template?.role || listing?.creator) && <p>{template?.role || listing?.creator}</p>}
          </div>
        </header>}
        {!creating && listing && skills && <>
          {listing.description && <p className="agent-template-description">{listing.description}</p>}
          <div className="agent-template-metadata">
            {[...new Set(listing.categories)].map(category => <span key={category}>{category}</span>)}
            <span>技能: {skills.length}</span>
            {date && <time dateTime={date.toISOString()}>{date.toLocaleDateString('zh-CN')}</time>}
          </div>
          <AgentTemplateSkills skills={skills} />
        </>}
        {children}
      </div>
      {footer && <footer className="agent-template-footer">{footer}</footer>}
    </div>
  </Dialog>
}
