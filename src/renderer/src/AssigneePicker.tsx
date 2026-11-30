import type { Snapshot } from '../../shared/application-api'
import { Combobox } from './ui-kit/Combobox'
import { useUiLanguage } from './ui-language'
import './assignee-picker.css'

type AssigneeOption = { id: string; name: string; description?: string }

export function taskAgentAssignees(snapshot: Snapshot, spaceId: string, explainAutomation = true): AssigneeOption[] {
  const english = snapshot.account.current?.uiLanguage === 'en'
  return snapshot.agents.flatMap(agent => {
    const auth = agent.authorization
    if (auth.spaceId !== spaceId || auth.archived || auth.entryControls?.assignment === false) return []
    const remote = snapshot.workspace.supportsRemoteAgentAssignmentRuns && auth.ownerId === snapshot.account.current?.id ? auth.remoteMachine : undefined
    const machine = remote && snapshot.workspace.machines?.find(item => item.id === remote.id)
    if (!auth.canStart && (!remote || machine?.status === 'disconnected')) return []
    const authorized = remote ? snapshot.workspace.remoteAgentAssignmentConsent : snapshot.workspace.agentAssignmentConsent
    const description = explainAutomation && authorized && auth.entryControls?.autoAssignment
      ? english ? `Runs on ${remote?.name ?? 'this device'} when the task is to do or in progress`
        : `进入待开始或进行中后在${remote ? remote.name : '本机'}自动运行`
      : remote?.name
    return [{ id: agent.id, name: agent.name, description }]
  })
}

export function AssigneePicker({ value, currentName, members, agents, crews, disabled, onChange }: {
  value: string; currentName: string; members: AssigneeOption[]; agents: AssigneeOption[]; crews: AssigneeOption[]
  disabled: boolean; onChange: (value: string) => void
}) {
  const { t } = useUiLanguage()
  return <Combobox label={t('任务处理人', 'Task assignee')} value={value} valueLabel={currentName} disabled={disabled} className="assignee-picker-trigger"
    searchPlaceholder={t('搜索成员、Agent 或小队', 'Search members, agents or crews')} emptyText={t('没有找到匹配的处理人。', 'No matching assignees.')} onValueChange={next => { if (next !== value) onChange(next) }}
    groups={[
      { options: [{ value: '', label: t('未指派', 'Unassigned') }] },
      { label: t('成员', 'Members'), options: members.map(item => ({ value: `member:${item.id}`, label: item.name })) },
      { label: t('Agent', 'Agents'), options: agents.map(item => ({ value: `agent:${item.id}`, label: item.name, description: item.description })) },
      { label: t('小队', 'Crews'), options: crews.map(item => ({ value: `crew:${item.id}`, label: item.name })) },
    ].filter(group => group.options.length)} />
}
import { useState } from 'react'
import { Button, ButtonArrow } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'

export function MultipleAssigneePicker({ value, members, agents, crews, disabled, onChange, label, hasHidden = false, agentSnapshots }: {
  value: string[]; members: AssigneeOption[]; agents: AssigneeOption[]; crews: AssigneeOption[]
  disabled: boolean; onChange: (value: string[]) => void; label?: string; hasHidden?: boolean; agentSnapshots?: readonly AssigneeOption[]
}) {
  const { t } = useUiLanguage()
  const pickerLabel = label ?? t('任务处理人', 'Task assignees')
  const unavailableLabel = t('不可用的处理人', 'Unavailable assignee')
  const joiner = t('、', ', ')
  const [query, setQuery] = useState('')
  const groups = [
    { label: t('成员', 'Members'), items: members.map(item => ({ ...item, key: `member:${item.id}` })) },
    { label: t('Agent', 'Agents'), items: agents.map(item => ({ ...item, key: `agent:${item.id}` })) },
    { label: t('小队', 'Crews'), items: crews.map(item => ({ ...item, key: `crew:${item.id}` })) },
  ]
  const knownKeys = new Set(groups.flatMap(group => group.items.map(item => item.key)))
  const unavailable = value.filter(key => !knownKeys.has(key)).map(key => ({
    id: key, key, name: agentSnapshots?.find(agent => key === `agent:${agent.id}`)?.name ?? unavailableLabel,
  }))
  if (unavailable.length) groups.push({ label: t('当前已选', 'Selected assignees'), items: unavailable })
  const names = value.map(key => groups.flatMap(group => group.items).find(item => item.key === key)?.name ?? unavailableLabel)
  if (hasHidden) names.push(t('其他不可见处理人', 'Other assignees'))
  const filtered = groups.map(group => ({ ...group, items: group.items.filter(item => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) })).filter(group => group.items.length)
  return <Popover><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="assignee-picker-trigger" aria-label={pickerLabel} disabled={disabled}>
    <span>{names.length ? names.join(joiner) : t('未指派', 'Unassigned')}</span><ButtonArrow aria-hidden="true" />
  </Button></PopoverTrigger><PopoverContent align="start" collisionPadding={8} className="multiple-assignee-popover" aria-label={t(`${pickerLabel}选择`, 'Choose assignees')}>
    <Input type="search" aria-label={t('搜索处理人', 'Search assignees')} placeholder={t('搜索成员、Agent 或小队', 'Search members, agents or crews')} value={query} onChange={event => setQuery(event.target.value)} />
    <div className="multiple-assignee-list">{filtered.map(group => <fieldset key={group.label}><legend>{group.label}</legend>{group.items.map(item => <label key={item.key}>
      <Checkbox checked={value.includes(item.key)} disabled={disabled} onCheckedChange={checked => onChange(checked === true ? [...value, item.key] : value.filter(key => key !== item.key))} />
      <span>{item.name}{item.description && <small>{item.description}</small>}</span>
    </label>)}</fieldset>)}{!filtered.length && <p>{t('没有找到匹配的处理人。', 'No matching assignees.')}</p>}</div>
  </PopoverContent></Popover>
}
