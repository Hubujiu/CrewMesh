import { FeedbackNotice } from './Feedback'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { LockKeyhole, MoreHorizontal, Plus } from './ui-kit/icons'
import { isBuiltInTaskRelation, taskRelationLabels } from '../../shared/project'
import type { ProjectConfig, RelationType } from '../../shared/project'
import type { ProjectMutation } from './project-ui'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Checkbox } from './ui-kit/Checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { useUiLanguage } from './ui-language'
import './task-relation-settings.css'

const englishErrors = new Map([
  ['共享定义请在组织设置中管理。', 'Manage shared relation types in organization settings.'],
  ['共享关系请在组织设置中管理。', 'Manage shared relation types in organization settings.'],
  ['内置关系类型不可删除。', 'Built-in relation types are locked.'],
  ['内置关系类型不可修改。', 'Built-in relation types are locked.'],
  ['关系类型不存在。', 'This relation type no longer exists.'],
  ['定义仍被使用，无法删除。', 'Remove this type from saved view filters before deleting it.'],
  ['请先移除使用此类型的任务关联。', 'Remove the task relations that use this type before deleting it.'],
  ['只有组织设置可以修改共享范围。', 'Update the sharing scope in organization settings.'],
  ['请输入反向名称。', 'Enter an incoming description.'],
])

export function TaskRelationSettings({ config, writable, pending, error, clearError, mutate, supportsManagement, allowOrganizationSharing = false }: {
  config: ProjectConfig; writable: boolean; pending: boolean; error: string; clearError?: () => void; mutate: ProjectMutation; supportsManagement: boolean; allowOrganizationSharing?: boolean
}) {
  const { t, language } = useUiLanguage()
  const [editing, setEditing] = useState<RelationType | null>()
  const [removing, setRemoving] = useState<RelationType>()
  const [feedback, setFeedback] = useState<'created' | 'updated' | 'deleted'>()
  const [menu, setMenu] = useState('')
  const [name, setName] = useState('')
  const [outgoing, setOutgoing] = useState('')
  const [incoming, setIncoming] = useState('')
  const [symmetric, setSymmetric] = useState(false)
  const [syncExisting, setSyncExisting] = useState(false)
  const transferFocus = useRef(false)
  const createButton = useRef<HTMLButtonElement>(null)
  const origin = useRef<HTMLButtonElement | undefined>(undefined)
  const rowActions = useRef(new Map<string, HTMLButtonElement>())
  const title = t('任务关联类型', 'Task relation types')
  const errorText = language === 'en' ? englishErrors.get(error) ?? error : error
  const nameLabel = t('名称', 'Name'), outgoingLabel = t('链出描述', 'Outgoing description'), incomingLabel = t('链入描述', 'Incoming description')
  const cancelLabel = t('取消', 'Cancel'), deleteLabel = t('删除', 'Delete')

  function beginDialog(item: RelationType | null) {
    origin.current = item ? rowActions.current.get(item.id) : createButton.current ?? undefined
    setFeedback(undefined)
    clearError?.()
  }
  function open(item: RelationType | null) {
    beginDialog(item)
    setName(item?.name ?? '')
    setOutgoing(item?.outgoingName ?? item?.name ?? '')
    setIncoming(item?.inverseName ?? '')
    setSymmetric(!!item?.symmetric)
    setSyncExisting(item ? item.shared === true : allowOrganizationSharing)
    setEditing(item)
  }
  function dismiss(deleted = false) {
    setEditing(undefined)
    setRemoving(undefined)
    clearError?.()
    const trigger = deleted ? createButton.current : origin.current
    requestAnimationFrame(() => {
      if (trigger?.isConnected && !trigger.disabled) trigger.focus()
      else createButton.current?.focus()
    })
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!writable || pending || !name.trim() || (!symmetric && !incoming.trim()) || (supportsManagement && !outgoing.trim())) return
    mutate({ type: 'project.relation', spaceId: config.spaceId, name: name.trim(), inverseName: symmetric && !editing ? (supportsManagement ? outgoing.trim() : name.trim()) : incoming.trim(),
      ...(!editing ? { symmetric } : {}),
      ...(supportsManagement ? { id: editing?.id, outgoingName: outgoing.trim() } : {}),
      ...(allowOrganizationSharing && (!editing || syncExisting !== (editing.shared === true)) ? { syncExisting } : {}) }, () => {
      setFeedback(editing ? 'updated' : 'created')
      dismiss()
    })
  }
  return <section className="task-relation-settings" aria-label={title}>
    <div className="task-relation-heading"><div><h2>{title}</h2><p className="team-muted">{t('管理任务之间的关联。内置类型为锁定状态。', 'Define how tasks relate to each other. Built-in types are locked.')}</p></div>
      {writable && <Button ref={createButton} type="button" className="team-primary" disabled={pending} onClick={() => open(null)}><Plus size={15} />{t('新建关联类型', 'New relation type')}</Button>}</div>
    {!supportsManagement && <p className="team-muted" data-feedback="warning">{t('升级团队服务后可设置链出描述、编辑和删除自定义类型。', 'Update the team service to set outgoing descriptions and manage custom types.')}</p>}
    {errorText && editing === undefined && !removing && <p className="team-error" role="alert" data-feedback="error">{errorText}</p>}
    <Table className="task-relation-table" wrapperProps={{ className: 'task-relation-table-wrap', role: 'region', 'aria-label': t('关联类型列表', 'Relation types'), tabIndex: 0 }}>
      <TableHeader><TableRow><TableHead scope="col">{nameLabel}</TableHead><TableHead scope="col">{outgoingLabel}</TableHead><TableHead scope="col">{incomingLabel}</TableHead><TableHead scope="col"><span className="task-relation-sr">{t('操作', 'Actions')}</span></TableHead></TableRow></TableHeader>
      <TableBody>{config.relationTypes.map(item => {
        const builtIn = isBuiltInTaskRelation(item.id)
        const locked = builtIn || item.shared === true && !allowOrganizationSharing
        const labels = taskRelationLabels(item, language)
        const actionLabel = t(`${labels.name}的操作`, `Actions for ${labels.name}`)
        return <TableRow key={item.id}><TableCell><strong>{labels.name}</strong>{(builtIn || item.shared) && <span className="task-relation-builtin">{builtIn ? t('内置', 'Built in') : t('组织共享', 'Shared')}</span>}</TableCell>
          <TableCell>{labels.outgoing}</TableCell><TableCell>{labels.incoming}</TableCell><TableCell>
            {locked ? <LockKeyhole size={15} aria-label={builtIn ? t('内置类型，不可修改', 'Locked built-in type') : t('在组织设置中编辑', 'Edit in organization settings')} /> : writable && supportsManagement ? <DropdownMenu modal={false} open={menu === item.id} onOpenChange={open => setMenu(open ? item.id : '')}>
              <DropdownMenuTrigger asChild><Button ref={node => {
                if (node) rowActions.current.set(item.id, node)
                else rowActions.current.delete(item.id)
              }} type="button" className="icon-button" aria-label={actionLabel} disabled={pending}><MoreHorizontal size={17} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label={actionLabel} onCloseAutoFocus={event => { if (transferFocus.current) event.preventDefault(); transferFocus.current = false }}>
                <DropdownMenuItem onSelect={() => { transferFocus.current = true; open(item) }}>{t('编辑', 'Edit')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { transferFocus.current = true; beginDialog(item); setRemoving(item) }}>{deleteLabel}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu> : null}
          </TableCell></TableRow>
      })}</TableBody>
    </Table>
    {!config.relationTypes.length && <p className="team-muted">{t('暂无关联类型。', 'No relation types yet.')}</p>}
    {feedback && editing === undefined && !removing && !errorText && <FeedbackNotice tone="success" message={{
      created: t('已创建关联类型', 'Relation type created'), updated: t('已保存关联类型', 'Relation type saved'), deleted: t('已删除关联类型', 'Relation type deleted'),
    }[feedback]} />}
    {editing !== undefined && <Modal title={editing ? t('编辑关联类型', 'Edit relation type') : t('创建关联类型', 'Create relation type')} className="task-relation-dialog" onClose={() => { if (!pending) dismiss() }}>
      <form className="team-form" onSubmit={submit}>
        <label>{nameLabel}<Input data-initial-focus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder={t('例如：验证', 'e.g. Verification')} /></label>
        {supportsManagement && <label>{outgoingLabel}<Input required maxLength={80} value={outgoing} onChange={event => setOutgoing(event.target.value)} placeholder={t('例如：验证', 'e.g. Verifies')} /></label>}
        {!editing && <label className="team-checkbox"><Checkbox checked={symmetric} onCheckedChange={checked => setSymmetric(checked === true)} />{t('双向关系（同一对任务只记录一次）', 'Symmetric relation (one link per task pair)')}</label>}
        {(!symmetric || editing) && <label>{incomingLabel}<Input required maxLength={80} value={incoming} onChange={event => setIncoming(event.target.value)} placeholder={t('例如：被验证', 'e.g. Verified by')} /></label>}
        {(!symmetric || editing) && <p className="team-muted task-relation-hint">{t('链出描述用于源任务，链入描述用于被关联任务。', 'The source task shows the outgoing description. The linked task shows the incoming description.')}</p>}
        {allowOrganizationSharing && <label className="team-checkbox"><Checkbox aria-label={t('同步到现有和新建空间', 'Sync to existing and new spaces')} checked={syncExisting} disabled={pending} onCheckedChange={checked => setSyncExisting(checked === true)} />{t('同步到现有和新建空间', 'Sync to existing and new spaces')}</label>}
        {allowOrganizationSharing && editing?.shared && !syncExisting && <p className="team-muted task-relation-hint">{t('停止同步后，各空间保留现有类型和任务关联。', 'Spaces keep their existing types and task relations when syncing stops.')}</p>}
        {errorText && <p className="team-error" role="alert" data-feedback="error">{errorText}</p>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => dismiss()}>{cancelLabel}</Button><Button type="submit" variant="primary" disabled={pending || !name.trim() || (!symmetric && !incoming.trim()) || (supportsManagement && !outgoing.trim())}>{t('保存', 'Save')}</Button></div>
      </form>
    </Modal>}
    {removing && <Modal title={t('删除关联类型', 'Delete relation type')} onClose={() => { if (!pending) dismiss() }}>
      <div className="team-form">
        <p>{t(`确定删除“${removing.name}”吗？`, `Delete “${removing.name}”?`)} {allowOrganizationSharing && removing.shared
          ? t('各空间保留现有类型和任务关联。', 'Spaces keep their existing types and task relations.')
          : t('已使用的类型可能需要先移除相关任务关联。', 'A type in use may require removing its task relations first.')}</p>
        {errorText && <p className="team-error" role="alert" data-feedback="error">{errorText}</p>}
        <div className="team-actions">
          <Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={() => dismiss()}>{cancelLabel}</Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => mutate({ type: 'project.relationDelete', spaceId: config.spaceId, id: removing.id }, () => {
            setFeedback('deleted')
            dismiss(true)
          })}>{deleteLabel}</Button>
        </div>
      </div>
    </Modal>}
  </section>
}
