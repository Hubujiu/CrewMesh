import type { Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { ArrowUp, ChevronDown, Clock, ListTodo, Square, X, Zap } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'

export function ChatQueuedMessages({ messages, cancel }: { messages: NonNullable<Snapshot['queuedFollowUps']>; cancel?: (requestId: string) => void }) {
  const { t } = useUiLanguage()
  const [expanded, setExpanded] = useState(true)
  if (!messages.length) return null
  return <section className="chat-queue" aria-label={t('排队消息', 'Queued messages')}>
    <Button type="button" variant="ghost" size="sm" className="chat-queue-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <Clock size={15} aria-hidden="true" /><span>{t('排队消息', 'Queued messages')}</span>
      <span className="chat-queue-count">{messages.length}</span><ChevronDown size={14} aria-hidden="true" />
    </Button>
    {expanded && <ol className="chat-queue-items">{messages.map(item => <li key={item.requestId}>
      <ListTodo size={15} aria-hidden="true" /><span title={item.text}>{item.text}</span>
      {cancel && <Button type="button" variant="ghost" size="sm" mode="icon" title={t('取消排队', 'Cancel queued message')}
        aria-label={t('取消排队', 'Cancel queued message')} onClick={() => cancel(item.requestId)}><X size={14} aria-hidden="true" /></Button>}
    </li>)}</ol>}
  </section>
}

export function ChatFollowUpActions({ mode, steerAvailable, disabled, canSend, stopLabel, stopping, changeMode, stop }: {
  mode: 'queue' | 'steer'; steerAvailable: boolean; disabled?: boolean; canSend: boolean;
  stopLabel: string; stopping?: boolean; changeMode: (mode: 'queue' | 'steer') => void; stop?: () => void
}) {
  const { t } = useUiLanguage()
  const label = mode === 'steer' ? t('引导当前回合', 'Steer current turn') : t('排队发送', 'Queue message')
  const ModeIcon = mode === 'steer' ? Zap : ListTodo
  return <div className="chat-follow-up-actions">
    {stop && <Button type="button" variant="ghost" size="sm" mode="icon" className="chat-stop-action"
      aria-label={stopLabel} title={stopLabel} disabled={stopping} onClick={stop}><Square size={13} aria-hidden="true" /></Button>}
    <div className="chat-send-split" data-follow-up-mode={mode}>
      <Button type="submit" variant="ghost" size="sm" className="chat-follow-up-send" aria-label={label} title={label} disabled={!canSend}>
        <ModeIcon size={15} aria-hidden="true" /><span>{mode === 'steer' ? t('引导', 'Steer') : t('排队', 'Queue')}</span><ArrowUp size={14} className="chat-send-arrow" aria-hidden="true" />
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" className="chat-send-options"
          aria-label={t('选择发送方式', 'Choose send mode')} title={t('选择发送方式', 'Choose send mode')} disabled={disabled}><ChevronDown size={14} aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="chat-send-menu">
          <DropdownMenuItem onSelect={() => changeMode('queue')}><ListTodo size={16} aria-hidden="true" /><span><strong>{t('排队', 'Queue')}</strong><small>{t('当前回合结束后发送', 'Send after the current turn')}</small></span></DropdownMenuItem>
          <DropdownMenuItem disabled={!steerAvailable} onSelect={() => changeMode('steer')}><Zap size={16} aria-hidden="true" /><span><strong>{t('引导', 'Steer')}</strong><small>{t('立即发给当前回合', 'Send into the current turn')}</small></span></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
}
