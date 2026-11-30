import { useId } from 'react'
import { Languages } from './ui-kit/icons'
import type { AgentInstructionTranslation } from '../../shared/workspace'
import { useUiLanguage } from './ui-language'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Button } from './ui-kit/Button'
import { Switch } from './ui-kit/Switch'

export type InstructionTranslationControls = {
  settings: AgentInstructionTranslation
  available: boolean
  change: (action: 'enable' | 'disable' | 'retry') => void
}

export function InstructionTranslationControl({ settings, available, change, pending }: InstructionTranslationControls & { pending: boolean }) {
  const { t } = useUiLanguage()
  const label = useId()
  const description = useId()
  const enabled = settings.state !== 'off'
  const labelText = t('自动翻译为英文', 'Automatically translate to English')
  const statuses = {
    off: '',
    empty: t('保存指令后开始翻译。', 'Translation starts after you save instructions.'),
    waiting: settings.canProcess && !available
      ? t('等待本机 Codex 就绪。', 'Waiting for Codex on this computer.')
      : t('等待翻译。', 'Waiting for translation.'),
    translating: t('正在生成英文译文。', 'Translating to English.'),
    ready: t('已生成当前版本的英文译文。', 'English translation is ready for this version.'),
    failed: t('翻译未完成。当前使用原文。', 'Translation failed. Runs use the original text.'),
  }
  return <Popover>
    <PopoverTrigger asChild><Button type="button" size="sm" mode="icon" variant="ghost"
      aria-label={t('指令翻译', 'Instruction translation')} title={t('指令翻译', 'Instruction translation')}><Languages size={16} aria-hidden="true" /></Button></PopoverTrigger>
    <PopoverContent className="agent-instruction-translation" align="start" collisionPadding={12} aria-label={t('指令翻译', 'Instruction translation')}>
      <div className="agent-instruction-translation-heading">
        <strong id={label}>{labelText}</strong>
        <Switch size="sm" checked={enabled} disabled={pending || settings.inherited}
          aria-labelledby={label} aria-describedby={description} onCheckedChange={checked => change(checked ? 'enable' : 'disable')} />
      </div>
      <p id={description}>{t('使用本机 Codex 翻译已保存的指令。原文保留，译文就绪前使用原文运行。',
        'Codex on this computer translates saved instructions. Runs use the original text until a translation is ready.')}</p>
      {settings.inherited && <p>{t('此设置随指令继承自原 Agent。', 'This setting is inherited with the instructions.')}</p>}
      {enabled && <p role="status">{statuses[settings.state]}</p>}
      {!settings.inherited && (settings.state === 'failed' || (settings.state === 'waiting' && !settings.canProcess)) &&
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => change('retry')}>{t('在此设备重新翻译', 'Retry on this computer')}</Button>}
    </PopoverContent>
  </Popover>
}
