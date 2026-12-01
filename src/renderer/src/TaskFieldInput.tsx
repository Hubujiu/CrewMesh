import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { normalizeTaskWebUrl, taskWebUrlLimit } from '../../shared/project'
import type { TaskField, TaskFieldValue } from '../../shared/project'
import { taskTypeSwatch } from '../../shared/task-type-appearance'
import { MarkdownEditor } from './MarkdownEditor'
import type { TaskReferenceCandidate } from './VisualMarkdownEditor'
import { Lock } from './ui-kit/icons'
import { Combobox } from './ui-kit/Combobox'
import { Checkbox } from './ui-kit/Checkbox'
import { DateField } from './ui-kit/DateField'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { useUiLanguage } from './ui-language'
import './task-field-settings.css'

type FieldChoice = { id: string; name: string; private?: boolean }

function optionDot(field: TaskField, label: string) {
  const color = Object.hasOwn(field.optionColors ?? {}, label) ? field.optionColors?.[label] : undefined
  return color && taskTypeSwatch[color] ? <span aria-hidden="true" className="task-field-option-dot" style={{ background: taskTypeSwatch[color].color }} /> : null
}

function TaskWebUrlInput({ label, value, onChange }: { label: string; value: string; onChange: (value?: string) => void }) {
  const { t } = useUiLanguage()
  const errorId = useId()
  const [showError, setShowError] = useState(false)
  const invalid = !!value.trim() && !normalizeTaskWebUrl(value.trim())
  const announced = invalid && showError
  const message = t('请输入有效的 HTTP 或 HTTPS 链接。', 'Enter a valid HTTP or HTTPS link.')
  return <div className="task-field-url-input">
    <Input aria-label={label} type="url" placeholder="https://…" maxLength={taskWebUrlLimit} value={value}
      aria-invalid={announced || undefined} aria-describedby={announced ? errorId : undefined}
      ref={input => { input?.setCustomValidity(invalid ? message : '') }}
      onBlur={() => { if (invalid) setShowError(true) }}
      onInvalid={event => {
        if (!invalid) return
        event.preventDefault()
        setShowError(true)
        event.currentTarget.focus()
      }}
      onChange={event => {
        const next = event.target.value
        if (!next.trim() || normalizeTaskWebUrl(next.trim())) setShowError(false)
        onChange(next || undefined)
      }} />
    {announced && <p className="team-error" role="alert" id={errorId} data-feedback="error">{message}</p>}
  </div>
}

export function TaskFieldInput({ field, value, onChange, members, agents, crews, onCreateSubtask, onCreateTaskReference, memberPicker }: {
  field: TaskField; value: TaskFieldValue | undefined; onChange: (value: TaskFieldValue | undefined) => void
  memberPicker?: { open: boolean; onOpenChange: (open: boolean) => void; disabled: boolean; footer?: ReactNode }
  members: FieldChoice[]; agents: FieldChoice[]; crews: FieldChoice[]; onCreateSubtask?: (text: string) => void; onCreateTaskReference?: (candidate: TaskReferenceCandidate) => void
}) {
  const { t } = useUiLanguage()
  const unset = t('未设置', 'Not set')
  if (field.kind === 'multiselect') {
    const selected = Array.isArray(value) ? value : []
    return <div className="project-tag-picker" role="group" aria-label={field.name}>{(field.options ?? []).map(option =>
      <label key={option} className="team-checkbox"><Checkbox checked={selected.includes(option)} onCheckedChange={checked => {
        onChange(checked === true ? [...selected, option] : selected.filter(item => item !== option))
      }} /><span className="task-field-option-label">{optionDot(field, option)}{option}</span></label>)}</div>
  }
  if (field.kind === 'richtext') return <MarkdownEditor onCreateSubtask={onCreateSubtask} onCreateTaskReference={onCreateTaskReference} label={field.name} rows={3} maxLength={16000} value={String(value ?? '')} onChange={text => onChange(text || undefined)} />
  if (field.kind === 'member') {
    const scope = field.memberScope ?? 'members'
    const selected = String(value ?? '')
    const privateLabel = t('私有', 'Private')
    return <Combobox label={field.name} value={selected} valueLabel={selected ? t('当前对象不可用', 'Selected entry unavailable') : unset}
      open={memberPicker?.open} onOpenChange={memberPicker?.onOpenChange} side={memberPicker ? 'top' : undefined}
      closeOnSelect={!memberPicker} optionsDisabled={memberPicker?.disabled} footer={memberPicker?.footer ? () => memberPicker.footer : undefined}
      searchPlaceholder={t('搜索成员、Agent 或小队', 'Search members, agents or crews')} onValueChange={next => onChange(next || undefined)} groups={[
        { options: [{ value: '', label: unset }] },
        { label: t('成员', 'Members'), options: (scope === 'members' || scope === 'all' ? members : []).map(member => ({ value: member.id, label: member.name })) },
        { label: t('Agent', 'Agents'), options: (scope === 'agents' || scope === 'all' ? agents : []).map(agent => ({ value: `agent:${agent.id}`, label: agent.name, description: agent.private ? privateLabel : undefined, leading: agent.private ? <Lock size={14} aria-label={privateLabel} /> : undefined })) },
        { label: t('小队', 'Crews'), options: (scope === 'crews' || scope === 'all' ? crews : []).map(crew => ({ value: `crew:${crew.id}`, label: crew.name, description: crew.private ? privateLabel : undefined, leading: crew.private ? <Lock size={14} aria-label={privateLabel} /> : undefined })) },
      ]} />
  }
  if (field.kind === 'select' || field.kind === 'boolean') {
    const options = field.kind === 'boolean' ? [{ id: 'true', label: t('是', 'Yes') }, { id: 'false', label: t('否', 'No') }] : (field.options ?? []).map(id => ({ id, label: id }))
    const selected = String(value ?? '')
    return <Select aria-label={field.name} value={selected} onChange={event => {
      const next = event.target.value
      onChange(!next ? undefined : field.kind === 'boolean' ? next === 'true' : next)
    }}><option value="">{unset}</option>
      {selected && !options.some(option => option.id === selected) && <option value={selected} disabled>{t('当前值不可用', 'Current value unavailable')}</option>}
      {options.map(option => <option key={option.id} value={option.id}>{optionDot(field, option.id)}{option.label}</option>)}
    </Select>
  }
  if (field.kind === 'date') return <DateField aria-label={field.name} value={String(value ?? '')} onChange={event => onChange(event.target.value || undefined)} />
  if (field.kind === 'url') return <TaskWebUrlInput label={field.name} value={String(value ?? '')} onChange={onChange} />
  return <Input aria-label={field.name} type={field.kind === 'number' ? 'number' : 'text'}
    step={field.kind === 'number' ? 'any' : undefined} maxLength={2000} value={String(value ?? '')} onChange={event => {
      const next = event.target.value
      onChange(!next ? undefined : field.kind === 'number' ? event.target.valueAsNumber : next)
    }} />
}
