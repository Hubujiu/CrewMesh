import { FeedbackNotice } from './Feedback'
import { useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal, Plus, Search, Tag } from './ui-kit/icons'
import type { ProjectConfig, ProjectView, TaskLabel, TaskLabelGroup } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { useUiLanguage } from './ui-language'
import { Modal } from './Modal'
import type { ProjectMutation } from './project-ui'
import { shortDateTime } from './project-ui'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { Select } from './ui-kit/Select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { Textarea } from './ui-kit/Textarea'
import './task-labels.css'

type Target = { kind: 'label' | 'group'; id?: string; wasShared?: boolean }
const colors = [['蓝色', '#3374c9'], ['绿色', '#16865c'], ['紫色', '#8855c9'], ['橙色', '#d67824'], ['红色', '#c94848'], ['青色', '#138c8d']] as const
const colorPattern = /^#[0-9a-f]{6}$/i

export function LabelColor({ color }: { color?: string }) {
  return <span className="task-label-color" style={colorPattern.test(color ?? '') ? { backgroundColor: color } : undefined} aria-hidden="true" />
}

export function TaskLabelScope({ spaces, selected, choose, disabled }: { spaces: readonly Space[]; selected: string | null; choose: (spaceId: string | null) => void; disabled?: boolean }) {
  const { t } = useUiLanguage()
  const available = spaces.filter(space => !!space.role && (!space.archived || space.id === selected))
  return <Select className="task-label-scope" aria-label={t('标签范围', 'Label scope')} value={selected ?? ''} disabled={disabled} onChange={event => choose(event.target.value || null)}>
    <option value="">{t('组织', 'Organization')}</option>{available.map(space => <option key={space.id} value={space.id}>{space.id === selected ? t(`空间 · ${space.name}`, `Space · ${space.name}`) : space.name}{space.archived ? t('（已停用）', ' (archived)') : ''}</option>)}
  </Select>
}

export function TaskLabelSettings({ config, project, organizationDefaults = false, writable, pending, error, mutate, supportsGroups, scopeControl, allowOrganizationSharing = false }: {
  config: ProjectConfig; project: ProjectView; organizationDefaults?: boolean; writable: boolean; pending: boolean; error: string
  mutate: ProjectMutation; supportsGroups: boolean; scopeControl?: ReactNode; allowOrganizationSharing?: boolean
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [feedback, setFeedback] = useState('')
  const [menu, setMenu] = useState('')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const toDialog = useRef(false)
  const [editor, setEditor] = useState<Target>()
  const [removing, setRemoving] = useState<{ kind: Target['kind']; id: string; name: string; shared?: boolean }>()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('')
  const [groupId, setGroupId] = useState('')
  const [mode, setMode] = useState<TaskLabelGroup['mode']>('single')
  const [legacyGroup, setLegacyGroup] = useState('')
  const [syncExisting, setSyncExisting] = useState(false)
  const groups = config.labelGroups ?? []
  const selectedGroup = groups.find(item => item.id === groupId)
  const needsSharedGroup = allowOrganizationSharing && editor?.kind === 'label' && syncExisting && selectedGroup && !selectedGroup.shared
  const hasSharedLabels = allowOrganizationSharing && editor?.kind === 'group' && !!editor.id && config.labels.some(item => item.groupId === editor.id && item.shared)
  const usage = useMemo(() => {
    const counts = new Map<string, number>()
    const applied = new Map<string, number>()
    for (const task of project.tasks) {
      if (!organizationDefaults && task.spaceId !== config.spaceId) continue
      for (const id of task.labels) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    for (const source of organizationDefaults ? project.configs : [config]) {
      for (const label of source.labels) {
        if (label.lastAppliedAt) applied.set(label.id, Math.max(applied.get(label.id) ?? 0, label.lastAppliedAt))
      }
    }
    return { counts, applied }
  }, [project, config, organizationDefaults])
  const search = query.trim().toLocaleLowerCase()
  const matches = (...values: (string | undefined)[]) => values.some(value => value?.toLocaleLowerCase().includes(search))

  function edit(kind: Target['kind'], item?: TaskLabel | TaskLabelGroup, inGroup = '') {
    const label = item && !('mode' in item) ? item : undefined
    setName(item?.name ?? '')
    setDescription(item?.description ?? '')
    setColor(item?.color ?? '')
    setGroupId(label ? label.groupId ?? (label.group ? 'legacy' : '') : inGroup)
    setLegacyGroup(label?.group ?? '')
    setMode(item && 'mode' in item ? item.mode : 'single')
    setSyncExisting(item ? item.shared === true : allowOrganizationSharing && (!inGroup || groups.some(group => group.id === inGroup && group.shared)))
    setPaletteOpen(false)
    setEditor({ kind, id: item?.id, wasShared: item?.shared === true })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor || !writable || pending || !name.trim() || (color && !colorPattern.test(color)) || needsSharedGroup) return
    const common = { spaceId: config.spaceId, id: editor.id, name,
      ...(allowOrganizationSharing && (!editor.id || syncExisting !== editor.wasShared) ? { syncExisting } : {}) }
    const saved = () => {
      setFeedback(`${editor.id ? '已保存' : '已创建'}${editor.kind === 'group' ? '分组' : '标签'}`)
      setEditor(undefined)
      setQuery('')
      setFilter('')
      if (groupId) setCollapsed(previous => previous.filter(id => id !== groupId))
    }
    if (editor.kind === 'group') {
      mutate({ type: 'project.labelGroup', ...common, description, color, mode }, saved)
    } else if (supportsGroups) {
      mutate({ type: 'project.label', ...common, description, color, groupId: groupId === 'legacy' ? undefined : groupId || null }, saved)
    } else {
      mutate({ type: 'project.label', ...common, group: legacyGroup || undefined }, saved)
    }
  }

  function actions(kind: Target['kind'], item: TaskLabel | TaskLabelGroup, empty: boolean) {
    if (!writable) return null
    if (item.shared && !organizationDefaults) return kind === 'group' && supportsGroups
      ? <Button type="button" variant="ghost" size="xs" mode="icon" aria-label={`向${item.name}添加空间标签`} title="添加空间标签" disabled={pending} onClick={() => edit('label', undefined, item.id)}><Plus size={15} /></Button>
      : null
    if (!supportsGroups) return <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => edit(kind, item)}>编辑</Button>
    const menuKey = `${kind}:${item.id}`
    const openDialog = (open: () => void) => { toDialog.current = true; open() }
    return <DropdownMenu modal={false} open={menu === menuKey} onOpenChange={value => setMenu(value ? menuKey : '')}>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="xs" mode="icon" aria-label={`${item.name}的操作`} disabled={pending}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={`${item.name}的操作`}
        onCloseAutoFocus={event => { if (toDialog.current) { event.preventDefault(); toDialog.current = false } }}>
        <DropdownMenuItem onSelect={() => openDialog(() => edit(kind, item))}>编辑</DropdownMenuItem>
        {kind === 'group' && <DropdownMenuItem onSelect={() => openDialog(() => edit('label', undefined, item.id))}>在分组中新建标签</DropdownMenuItem>}
        <DropdownMenuItem disabled={kind === 'group' && !empty} onSelect={() => openDialog(() => setRemoving({ kind, id: item.id, name: item.name, shared: item.shared }))}>删除</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  }

  function labelRow(label: TaskLabel, nested = false) {
    const applied = usage.applied.get(label.id)
    return <TableRow key={label.id} className={nested ? 'task-label-nested-row' : undefined}>
      <TableCell><span className="task-label-cell-name"><LabelColor color={label.color} /><strong>{label.name}</strong>{!nested && label.group && <small>{label.group}</small>}{label.shared && <small className="task-label-shared">组织共享</small>}</span></TableCell>
      <TableCell>{label.description || '—'}</TableCell><TableCell>{usage.counts.get(label.id) ?? 0}</TableCell>
      <TableCell>{applied ? shortDateTime.format(applied) : '—'}</TableCell>
      <TableCell>{label.createdAt ? shortDateTime.format(label.createdAt) : '—'}</TableCell>
      <TableCell className="task-label-row-actions">{actions('label', label, true)}</TableCell>
    </TableRow>
  }

  const rows = groups.flatMap(group => {
    if (filter && filter !== group.id) return []
    const labels = config.labels.filter(label => label.groupId === group.id)
    const groupMatches = matches(group.name, group.description)
    const visible = labels.filter(label => groupMatches || matches(label.name, label.description))
    if (!groupMatches && !visible.length) return []
    const expanded = !!search || !collapsed.includes(group.id)
    return [<TableRow className="task-label-group-row" key={`group:${group.id}`}>
      <TableCell><span className="task-label-cell-name">{labels.length > 0 && <Button type="button" variant="ghost" size="xs" mode="icon"
        aria-label={`${expanded ? '收起' : '展开'}${group.name}`} aria-expanded={expanded} disabled={!!search}
        onClick={() => setCollapsed(previous => expanded ? [...previous, group.id] : previous.filter(id => id !== group.id))}>
        {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      </Button>}<LabelColor color={group.color} /><strong>{group.name}</strong><small>{group.mode === 'single' ? '单选' : '多选'}</small>{group.shared && <small className="task-label-shared">组织共享</small>}</span></TableCell>
      <TableCell>{group.description || '—'}</TableCell><TableCell colSpan={3}>{labels.length} 个标签</TableCell>
      <TableCell className="task-label-row-actions">{actions('group', group, labels.length === 0)}</TableCell>
    </TableRow>, ...(expanded ? visible.map(label => labelRow(label, true)) : [])]
  })
  if (!filter || filter === 'ungrouped') rows.push(...config.labels.filter(label => !groups.some(group => group.id === label.groupId)
    && matches(label.name, label.description, label.group)).map(label => labelRow(label)))

  return <section className="task-label-settings" aria-label="任务标签设置">
    <header className="task-label-settings-heading"><div><h2>任务标签</h2><p className="team-muted">{organizationDefaults ? (allowOrganizationSharing ? '共享的分组和标签可在现有及新建空间使用。' : '组织默认标签会用于新建空间。') : '创建和管理此空间可用的标签。'}</p></div></header>
    <div className="task-label-tools">
      <label className="search-field task-label-search"><Search size={15} aria-hidden="true" /><Input type="search" aria-label="搜索任务标签" value={query} onChange={event => setQuery(event.target.value)} placeholder="按名称或描述搜索" /></label>
      {scopeControl}
      {groups.length > 0 && <Select aria-label="按标签分组筛选" value={filter} onChange={event => setFilter(event.target.value)}><option value="">全部分组</option><option value="ungrouped">无分组</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select>}
      {writable && <div className="task-label-create-actions">
        {supportsGroups && <Button type="button" variant="outline" size="sm" onClick={() => edit('group')} disabled={pending}><Plus size={14} aria-hidden="true" />新建分组</Button>}
        <Button type="button" variant="primary" size="sm" onClick={() => edit('label')} disabled={pending}><Plus size={14} aria-hidden="true" />新建标签</Button>
      </div>}
    </div>
    {rows.length ? <Table aria-label="任务标签列表" wrapperProps={{ className: 'task-label-table-wrap', tabIndex: 0 }} className="task-label-table">
      <TableHeader><TableRow><TableHead>名称</TableHead><TableHead>描述</TableHead><TableHead>任务</TableHead><TableHead>上次应用</TableHead><TableHead>创建时间</TableHead><TableHead aria-label="操作" /></TableRow></TableHeader>
      <TableBody>{rows}</TableBody>
    </Table> : search || filter ? <p className="task-label-empty team-muted"><Tag size={17} aria-hidden="true" />没有符合条件的标签。</p> :
      <div className="task-label-empty-state"><span className="task-label-empty-icon"><Tag size={21} aria-hidden="true" /></span>
        <strong>还没有标签</strong><p className="team-muted">标签可帮助按主题、领域或优先级组织任务。</p>
        {writable && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => edit('label')}>创建标签</Button>}
      </div>}
    {error && !editor && !removing && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {feedback && !editor && !removing && !error && <FeedbackNotice message={feedback} />}
    {editor && <Modal className="task-label-dialog project-modal" title={`${editor.id ? '编辑' : '创建'}${editor.kind === 'group' ? '分组' : '标签'}`} onClose={() => { if (!pending) setEditor(undefined) }}>
      <form className="team-form" onSubmit={submit}>
        <label>名称<Input data-initial-focus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder={editor.kind === 'group' ? '例如 严重程度' : '例如 改进'} /></label>
        {supportsGroups && <>
          <label>描述<Textarea rows={2} maxLength={1000} value={description} onChange={event => setDescription(event.target.value)} placeholder="可选" /></label>
          <div className="task-label-color-field"><label>颜色<Input aria-label="颜色" maxLength={7} value={color} onChange={event => setColor(event.target.value.trim())} placeholder="#3374c9（可留空）" /></label>
            <Popover open={paletteOpen} onOpenChange={setPaletteOpen}><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label="选择颜色"><LabelColor color={color} /></Button></PopoverTrigger>
              <PopoverContent align="end" className="task-label-palette" aria-label="常用颜色">{colors.map(([label, value]) => <Button key={value} type="button" variant="ghost" size="sm" mode="icon" aria-label={label} aria-pressed={color === value} onClick={() => { setColor(value); setPaletteOpen(false) }}><LabelColor color={value} /></Button>)}</PopoverContent>
            </Popover></div>
          {editor.kind === 'group' ? <fieldset><legend>分组类型</legend><RadioGroup aria-label="分组类型" value={mode} onValueChange={value => setMode(value as TaskLabelGroup['mode'])} className="task-label-mode-options">
            {([['single', '单选', '每个任务最多选择 1 个标签'], ['multiple', '多选', '每个任务可选择多个标签']] as const).map(([id, label, hint]) => <label key={id} className="task-label-mode" data-selected={mode === id}><RadioGroupItem value={id} /><span>{label}<small>{hint}</small></span></label>)}
          </RadioGroup></fieldset> : <label>分组<Select aria-label="分组" value={groupId} onChange={event => setGroupId(event.target.value)}><option value="">无分组</option>{legacyGroup && <option value="legacy">保留旧分组 · {legacyGroup}</option>}{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></label>}
        </>}
        {!supportsGroups && <label>分组<Input maxLength={80} value={legacyGroup} onChange={event => setLegacyGroup(event.target.value)} /></label>}
        {allowOrganizationSharing && <label className="team-checkbox"><Checkbox aria-label="同步到现有和新建空间" checked={syncExisting} disabled={pending || hasSharedLabels} onCheckedChange={checked => setSyncExisting(checked === true)} />同步到现有和新建空间</label>}
        {needsSharedGroup && <p className="team-muted" data-feedback="warning">请先共享所选分组，或取消同步此标签。</p>}
        {hasSharedLabels && <p className="team-muted" data-feedback="warning">取消分组同步前，请先取消其中共享标签的同步。</p>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => setEditor(undefined)}>取消</Button>
          <Button type="submit" variant="primary" disabled={pending || !name.trim() || !!color && !colorPattern.test(color) || !!needsSharedGroup}>保存</Button></div>
      </form>
    </Modal>}
    {removing && <Modal title={removing.kind === 'group' ? '删除标签分组' : '删除标签'} onClose={() => { if (!pending) setRemoving(undefined) }}>
      <p>确定删除「{removing.name}」吗？{organizationDefaults && removing.shared && '各空间保留现有副本和已用记录。'}</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => setRemoving(undefined)}>取消</Button>
        <Button type="button" variant="destructive" disabled={pending} onClick={() => mutate({ type: removing.kind === 'group' ? 'project.labelGroupDelete' : 'project.labelDelete', spaceId: config.spaceId, id: removing.id }, () => {
          setFeedback(removing.kind === 'group' ? '已删除分组' : '已删除标签'); setRemoving(undefined); setFilter('')
        })}>删除</Button></div>
    </Modal>}
  </section>
}
