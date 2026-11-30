import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import { useUiLanguage } from './ui-language'
import './triage-display.css'

export const maxTriageSubscribers = 100
export type TriagePreferences = {
  sort: 'entered' | 'created' | 'updated'
  ascending: boolean
  snoozed: boolean
  key: boolean
  dueDate: boolean
  subscribed: boolean
  subscriberIds: string[]
}
const defaultTriagePreferences: TriagePreferences = { sort: 'entered', ascending: false, snoozed: false, key: true, dueDate: false, subscribed: false, subscriberIds: [] }
export function readTriagePreferences(key: string): TriagePreferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}')
    const storedSubscribers: unknown = value.subscriberIds
    const subscriberIds = Array.isArray(storedSubscribers)
      ? [...new Set(storedSubscribers.filter((id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)))].slice(0, maxTriageSubscribers)
      : []
    return {
      sort: value.sort === 'created' || value.sort === 'updated' ? value.sort : 'entered',
      ascending: value.ascending === true, snoozed: value.snoozed === true, key: value.key !== false,
      dueDate: value.dueDate === true, subscribed: value.subscribed === true, subscriberIds,
    }
  } catch { return defaultTriagePreferences }
}
export function TriageDisplayOptions({ value, change }: { value: TriagePreferences; change: (value: TriagePreferences) => void }) {
  const { t } = useUiLanguage()
  const display = t('分拣显示选项', 'Triage display options')
  const toggle = (key: 'snoozed' | 'key' | 'dueDate', label: string) => <label className="triage-display-toggle"><span>{label}</span><Switch size="sm" aria-label={label} checked={value[key]} onCheckedChange={checked => change({ ...value, [key]: checked })} /></label>
  return <Popover><PopoverTrigger asChild><Button type="button" className="secondary-button" aria-label={display}>{t('显示选项', 'Display options')}</Button></PopoverTrigger>
    <PopoverContent className="triage-display-popover" align="end" collisionPadding={10} aria-label={display}>
      <label>{t('排序', 'Sort by')}<Select aria-label={t('分拣排序', 'Triage sort')} value={value.sort} onChange={event => change({ ...value, sort: event.target.value as TriagePreferences['sort'] })}>
        <option value="entered">{t('进入分拣时间', 'Triage entry time')}</option><option value="created">{t('创建时间', 'Created date')}</option><option value="updated">{t('更新时间', 'Updated date')}</option>
      </Select></label>
      <label>{t('方向', 'Direction')}<Select aria-label={t('排序方向', 'Sort direction')} value={value.ascending ? 'asc' : 'desc'} onChange={event => change({ ...value, ascending: event.target.value === 'asc' })}>
        <option value="desc">{t('较新在前', 'Newest first')}</option><option value="asc">{t('较早在前', 'Oldest first')}</option>
      </Select></label>
      {value.sort === 'entered' && <small>{t('旧任务没有进入时间时按创建时间排序。', 'Tasks without an entry time are sorted by creation date.')}</small>}
      {toggle('snoozed', t('显示稍后处理', 'Show snoozed tasks'))}
      {toggle('key', t('显示任务 ID', 'Show task ID'))}
      {toggle('dueDate', t('显示截止日期', 'Show due date'))}
    </PopoverContent></Popover>
}
