import type { Snapshot } from '../../shared/application-api'
import type { CSSProperties } from 'react'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { BookOpen, Bot, Check, CodeXml, Compass, FlaskConical, Sparkles } from './ui-kit/icons'
import { agentAvatars, defaultBuiltInAssistant } from '../../shared/assistant'
import type { AgentAvatar, AgentIdentity } from '../../shared/assistant'

const avatars = {
  bot: { icon: Bot, label: '机器人' },
  code: { icon: CodeXml, label: '代码' },
  compass: { icon: Compass, label: '指南针' },
  sparkles: { icon: Sparkles, label: '星光' },
  book: { icon: BookOpen, label: '书本' },
  flask: { icon: FlaskConical, label: '烧瓶' },
}

export const builtInAgentFavoriteId = '__built_in__'

export function builtInAgent(snapshot: Snapshot, localizedName: string): AgentIdentity {
  return { id: '', ...defaultBuiltInAssistant, name: localizedName, ...snapshot.builtInAssistantIdentity }
}

export function AgentAvatarPicker({ value, label, disabled, change }: { value: AgentAvatar; label: string; disabled?: boolean; change: (avatar: AgentAvatar) => void }) {
  const { t } = useUiLanguage()
  return <fieldset className="agent-avatars" disabled={disabled}>
    <legend>{label}</legend>
    <div className="agent-avatar-options">
      {agentAvatars.map(avatar => {
        const name = t(avatars[avatar].label, avatar)
        const selected = value === avatar
        return <Button key={avatar} type="button" variant="ghost" className="agent-avatar-option"
          title={name} aria-label={name} aria-pressed={selected} onClick={() => change(avatar)}>
          <AgentIcon agent={{ id: 'preview', name: '', avatar }} size={19} />
          {selected && <span className="agent-avatar-check" aria-hidden="true"><Check size={10} /></span>}
        </Button>
      })}
    </div>
  </fieldset>
}

export function AgentIcon({ agent, size = 19 }: { agent: AgentIdentity; size?: number }) {
  const Icon = avatars[agent.avatar].icon
  const builtIn = !agent.id && agent.avatar === defaultBuiltInAssistant.avatar
  // Give default robots a stable identity across the directory, conversations and pickers.
  const hue = agent.avatar === 'bot' && agent.id && agent.id !== 'preview'
    ? Array.from(agent.id).reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 360 : undefined
  return <span className="agent-icon" data-avatar={builtIn ? 'default' : agent.avatar} data-tinted={hue !== undefined || undefined} data-brand={builtIn && !agent.avatarImage || undefined}
    style={hue === undefined ? undefined : { '--avatar-hue': hue } as CSSProperties} aria-hidden="true">
    {agent.avatarImage ? <img src={agent.avatarImage} alt="" /> : builtIn ? <img src="./icon.svg" alt="" /> : <Icon size={size} />}
  </span>
}
