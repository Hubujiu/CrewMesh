import type { Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { ListChecks, MoreHorizontal, Pencil, Plus } from './ui-kit/icons'
import { taskFieldKindLabel } from '../../shared/project'
import type { ProjectConfig, ProjectView, TaskField } from '../../shared/project'
import { taskTypeSwatch } from '../../shared/task-type-appearance'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Modal } from './Modal'
import { useUiLanguage } from './ui-language'
import './organization-task-fields.css'

// Usage is limited to visible space configurations; an unprojected creator is unknown.
export function OrganizationTaskFields({ config, project, snapshot, writable, pending, add, edit, openTypes, attach, expandedFieldId }: {
  config: ProjectConfig; project: ProjectView; snapshot: Snapshot; writable: boolean; pending: boolean
  add: () => void; edit: (field: TaskField) => void; attach?: (field:TaskField) => void; openTypes?: (spaceId: string, typeId?: string, fieldId?: string) => void
  expandedFieldId?: string
}) {
  const { t, language } = useUiLanguage()
  const [open, setOpen] = useState(expandedFieldId ?? '')
  const [choosingSpace, setChoosingSpace] = useState(false)
  const [spaceId, setSpaceId] = useState('')
  const transferFocus = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const choices = snapshot.workspace.spaces.filter(space => !!space.role && !space.archived)
  const spaceNames = new Map(choices.map(space => [space.id, space.name]))
  const addLabel = t('添加自定义字段', 'Add custom field')
  const spaceLabel = t('选择空间', 'Select a space')
  useEffect(() => {
    if (!expandedFieldId) return
    setOpen(expandedFieldId)
    const frame = requestAnimationFrame(() => list.current?.querySelector('[data-slot="accordion-item"][data-state="open"]')?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [expandedFieldId])
  function chooseSpace() { if (choices.length === 1) openTypes?.(choices[0].id); else { setSpaceId(''); setChoosingSpace(true) } }
  return <section className="organization-task-fields">
    <div className="organization-task-fields-heading"><div><h2>{t('自定义字段', 'Custom fields')}</h2><p>{t('可在任务类型中使用的组织字段。', 'Reusable organization fields for task types.')}</p></div>
      {writable && <Button type="button" className="team-primary" disabled={pending} onClick={add}><Plus size={15} />{addLabel}</Button>}</div>
    <div className="organization-task-fields-hint"><div><strong>{t('让字段显示在任务上', 'Show fields on tasks')}</strong><p>{t('将字段同步到空间后，再添加到对应任务类型。', 'Sync a field to a space, then add it to the task types that need it.')}</p></div>
      {openTypes && <Button type="button" variant="outline" onClick={chooseSpace}>{t('前往任务类型', 'Go to task types')}</Button>}</div>
    <Accordion ref={list} type="single" collapsible value={open} onValueChange={setOpen} className="organization-task-fields-list">
      {config.fields.map(field => {
        const uses = project.configs.filter(item => spaceNames.has(item.spaceId)).flatMap(item => item.types.filter(type => type.fieldIds.includes(field.id)).map(type => ({ spaceId: item.spaceId, type })))
        const creator = field.createdBy ? snapshot.workspace.members.find(member => member.id === field.createdBy)?.name : undefined
        const memberName = typeof field.defaultValue === 'string' && field.kind === 'member' ? (field.defaultValue.startsWith('agent:') ? snapshot.agents.find(agent => agent.id === String(field.defaultValue).slice(6))?.name : field.defaultValue.startsWith('crew:') ? snapshot.workspace.operations?.crews.find(crew => crew.id === String(field.defaultValue).slice(5))?.name : snapshot.workspace.members.find(member => member.id === field.defaultValue)?.name) : undefined
        const value = field.defaultValue === undefined
          ? field.hasHiddenDefault ? t('默认值不可见', 'Default value hidden') : t('无默认值', 'No default value')
          : Array.isArray(field.defaultValue) ? field.defaultValue.join(t('、', ', '))
            : typeof field.defaultValue === 'boolean' ? field.defaultValue ? t('是', 'Yes') : t('否', 'No')
              : memberName || (field.kind === 'member' ? t('当前对象不可用', 'Selected entry unavailable') : String(field.defaultValue))
        return <AccordionItem value={field.id} key={field.id}>
          <div className="organization-task-field-heading-row">
            <AccordionTrigger><span><strong>{field.name}</strong><small>{taskFieldKindLabel(field.kind, language)} · {t(`绑定 ${uses.length} 个可见任务类型`, `Used by ${uses.length} visible task ${uses.length === 1 ? 'type' : 'types'}`)}{field.shared ? t(' · 组织共享', ' · Shared') : ''}</small></span></AccordionTrigger>
            {writable && <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" mode="icon" size="sm" aria-label={t(`${field.name}的操作`, `Actions for ${field.name}`)} disabled={pending}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (transferFocus.current) event.preventDefault(); transferFocus.current = false }}>
                <DropdownMenuItem onSelect={() => { transferFocus.current = true; edit(field) }}><Pencil size={14} />{t('编辑字段', 'Edit field')}</DropdownMenuItem>{field.shared && attach && <DropdownMenuItem onSelect={() => { transferFocus.current = true; attach(field) }}>{t('添加到任务类型', 'Add to task types')}</DropdownMenuItem>}
              </DropdownMenuContent></DropdownMenu>}
          </div>
          <AccordionContent><dl><div><dt>{t('描述', 'Description')}</dt><dd>{field.description || t('无描述', 'No description')}</dd></div><div><dt>{t('默认值', 'Default value')}</dt><dd>{value}</dd></div>
            {!!field.options?.length && <div><dt>{t('选项', 'Options')}</dt><dd className="organization-task-field-options">{field.options.map(option => {
              const tone = Object.hasOwn(field.optionColors ?? {}, option) ? field.optionColors?.[option] : undefined
              return <span key={option}>{tone && <i aria-hidden="true" style={{ background: taskTypeSwatch[tone].color }} />}{option}</span>
            })}</dd></div>}
            {!!uses.length && <div><dt>{t('使用位置', 'Used in')}</dt><dd className="organization-task-field-uses">{uses.map(({spaceId, type}) => {
              const state = type.enabled === false ? t('（类型已停用）', ' (type disabled)') : type.disabledFieldIds?.includes(field.id) ? t('（字段已停用）', ' (field disabled)') : ''
              const label = `${spaceNames.get(spaceId)} · ${type.name}${state}`
              const key = `${spaceId}:${type.id}`
              return openTypes ? <Button key={key} type="button" variant="outline" size="sm" onClick={() => openTypes(spaceId, type.id, field.id)}>{label}</Button> : <span key={key}>{label}</span>
            })}</dd></div>}
            <div><dt>{t('创建者', 'Created by')}</dt><dd>{creator || t('未知', 'Unknown')}</dd></div>{field.createdAt && <div><dt>{t('创建时间', 'Created')}</dt><dd>{new Date(field.createdAt).toLocaleString(language)}</dd></div>}</dl>
          </AccordionContent>
        </AccordionItem>
      })}
    </Accordion>
    {!config.fields.length && <div className="organization-task-fields-empty">
      <ListChecks size={24} aria-hidden="true" /><p>{t('暂无自定义字段。', 'No custom fields yet.')}</p>
      {writable && <Button type="button" variant="outline" disabled={pending} onClick={add}>{addLabel}</Button>}
    </div>}
    {choosingSpace && <Modal title={spaceLabel} onClose={() => setChoosingSpace(false)}>
      <div className="team-form">{choices.length ? <>
        <Combobox label={spaceLabel} value={spaceId} onValueChange={setSpaceId} groups={[{ options: choices.map(space => ({ value: space.id, label: space.name, description: space.key })) }]} />
        <div className="team-actions">
          <Button type="button" variant="outline" onClick={() => setChoosingSpace(false)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" disabled={!choices.some(space => space.id === spaceId)} onClick={() => { setChoosingSpace(false); openTypes?.(spaceId) }}>{t('打开任务类型', 'Open task types')}</Button>
        </div>
      </> : <p>{t('没有可访问的空间。', 'No spaces available.')}</p>}</div>
    </Modal>}
  </section>
}
