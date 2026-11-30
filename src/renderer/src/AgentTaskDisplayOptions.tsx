import { useState } from 'react'
import { Settings2, X } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import './task-display-options.css'

export type AgentTaskDisplay = { grouped: boolean; showKey: boolean }

export function readAgentTaskDisplay(key: string): AgentTaskDisplay {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    return { grouped: saved?.grouped !== false, showKey: saved?.showKey !== false }
  } catch { return { grouped: true, showKey: true } }
}

export function AgentTaskDisplayOptions({ grouped, showKey, onGroupedChange, onShowKeyChange }: {
  grouped: boolean
  showKey: boolean
  onGroupedChange: (value: boolean) => void
  onShowKeyChange: (value: boolean) => void
}) {
  const { t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  const title = t('任务显示设置', 'Task display settings')
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button type="button" className="icon-button" aria-label={title} title={title}><Settings2 size={16} /></Button></PopoverTrigger>
    <PopoverContent align="end" collisionPadding={10} className="task-display-panel" aria-label={title} style={{ background: 'var(--surface)', color: 'var(--ink)' }}>
      <header><strong>{title}</strong><Button type="button" className="icon-button" aria-label={t('关闭显示设置', 'Close display settings')} onClick={() => setOpen(false)}><X size={16} /></Button></header>
      <div className="task-display-fields"><section aria-label={t('任务显示选项', 'Task display options')}>
        <label><span>{t('分组', 'Group by')}</span><Select aria-label={t('任务分组', 'Task grouping')} value={grouped ? 'status' : 'none'} onChange={event => onGroupedChange(event.target.value === 'status')}>
          <option value="status">{t('状态', 'Status')}</option><option value="none">{t('不分组', 'No grouping')}</option>
        </Select></label>
        <label className="task-display-check"><span>{t('显示任务编号', 'Show task ID')}</span><Switch size="sm" aria-label={t('显示任务编号', 'Show task ID')} checked={showKey} onCheckedChange={onShowKeyChange} /></label>
      </section></div>
    </PopoverContent>
  </Popover>
}

