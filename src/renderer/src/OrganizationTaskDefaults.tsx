import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import { defaultProjectConfig, emptyProject } from '../../shared/project'
import type { TaskStatus } from '../../shared/project'

import type { Space, WorkspaceCommand } from '../../shared/workspace'
import { ProjectSettings } from './ProjectPlanning'
import { TaskLabelScope, TaskLabelSettings } from './TaskLabelSettings'
import { OrganizationStatusDeleteDialog } from './OrganizationStatusDeleteDialog'
import { OrganizationStatusSyncDialog } from './OrganizationStatusSyncDialog'
import { OrganizationStatusUsageDialog } from './OrganizationStatusUsageDialog'
import { organizationStatusUsage } from './organization-status-usage'
import { OrganizationStatusAttachDialog } from './OrganizationStatusAttachDialog'
import { OrganizationFieldAttachDialog } from './OrganizationFieldAttachDialog'
import { OrganizationTaskFields } from './OrganizationTaskFields'
import { TaskFieldSettingsDialog } from './TaskFieldSettingsDialog'
import { TaskRelationSettings } from './TaskRelationSettings'
import type { ConfigCategory } from './ProjectPlanning'
import type { ProjectMutation } from './project-ui'
import { useWorkspaceAction } from './workspace-ui'
import { useUiLanguage } from './ui-language'
import './project.css'

type DefaultsCommand = Extract<WorkspaceCommand, { type: 'organization.taskDefaults' }>['command']

export function OrganizationTaskDefaults({ api, snapshot, category, openType, expandedFieldId, chooseLabelScope }: {
  api: AssistantApi; snapshot: Snapshot; category: Extract<ConfigCategory, 'statuses' | 'labels' | 'relationTypes' | 'fields'>
  openType?: (spaceId: string, typeId?: string, fieldId?: string) => void; expandedFieldId?: string; chooseLabelScope: (spaceId: string | null) => void
}) {
  const { t } = useUiLanguage()
  const action = useWorkspaceAction()
  const [fieldDialog, setFieldDialog] = useState<{fieldId?: string}>()
  const [deleteStatus, setDeleteStatus] = useState<TaskStatus>()
  const [usageStatusId, setUsageStatusId] = useState<string>()
  const [attachStatus, setAttachStatus] = useState<{id:string;created:boolean;mode?:'attach'|'detach'|'sync'}>()
  const [attachField, setAttachField] = useState<{id:string;created:boolean}>()
  const [attachNotice, setAttachNotice] = useState('')
  const [attachedFieldId, setAttachedFieldId] = useState<string>()
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  if (!organization) return null
  const config = snapshot.workspace.organizationTaskDefaults ?? defaultProjectConfig(organization.id)
  const writable = organization.role === 'owner' || organization.role === 'admin'
  const supportsCatalogSharing = snapshot.workspace.supportsTaskCatalogSharing === true
  const organizationProject = snapshot.workspace.project ?? emptyProject()
  const space: Space = { id: organization.id, name: organization.name, key: '', description: '', visibility: 'private', archived: false, role: writable ? 'admin' : 'member', canEdit: writable, canManageMembers: false, canJoin: false, members: [] }
  const mutate: ProjectMutation = (command, onSuccess) => {
    void action.run(async () => { const result = await api.workspaceCommand({ type: 'organization.taskDefaults', command: command as DefaultsCommand }); onSuccess?.(result) })
  }
  function openField(fieldId?: string) {
    action.clearError()
    setFieldDialog({ fieldId })
  }
  if (category === 'labels') return <TaskLabelSettings config={config}
    project={organizationProject} organizationDefaults writable={writable}
    pending={action.pending} error={action.error} mutate={mutate} supportsGroups={snapshot.workspace.supportsTaskLabelGroups === true} allowOrganizationSharing={supportsCatalogSharing}
    scopeControl={<TaskLabelScope spaces={snapshot.workspace.spaces} selected={null} choose={chooseLabelScope} disabled={action.pending} />} />
  if (category === 'fields') return <>
    {attachNotice && <FeedbackNotice message={attachNotice} />}
    <OrganizationTaskFields config={config} project={organizationProject} snapshot={snapshot} writable={writable} pending={action.pending}
      add={() => openField()} edit={field => openField(field.id)} openTypes={openType} expandedFieldId={attachedFieldId ?? expandedFieldId}
      attach={snapshot.workspace.supportsOrganizationFieldAttach ? field => setAttachField({ id: field.id, created: false }) : undefined} />
    {action.error && !fieldDialog && <p className="team-error" role="alert" data-feedback="error">{action.error}</p>}
    {fieldDialog && <TaskFieldSettingsDialog field={config.fields.find(field => field.id === fieldDialog.fieldId)} space={space} snapshot={snapshot}
      sharedDefaults defaultShared enhanced={snapshot.workspace.supportsTaskTypeManagement === true} pending={action.pending} error={action.error} mutate={mutate}
      close={() => { action.clearError(); setFieldDialog(undefined) }}
      created={(id, shared) => { if (shared && snapshot.workspace.supportsOrganizationFieldAttach) setAttachField({ id, created: true }) }} />}
    {attachField && config.fields.find(field => field.id === attachField.id) && <OrganizationFieldAttachDialog api={api} snapshot={snapshot}
      project={organizationProject} field={config.fields.find(field => field.id === attachField.id)!} created={attachField.created}
      attached={count => {
        setAttachedFieldId(attachField.id)
        setAttachNotice(t(`已添加到 ${count} 个任务类型。`, `Added to ${count} task ${count === 1 ? 'type' : 'types'}.`))
      }} close={() => setAttachField(undefined)} />}
  </>
  if (category === 'relationTypes') return <TaskRelationSettings key={`${snapshot.account.current?.id}:${organization.id}`} config={config} writable={writable} pending={action.pending} error={action.error} clearError={action.clearError}
    mutate={mutate} supportsManagement={snapshot.workspace.supportsTaskRelationManagement === true} allowOrganizationSharing={supportsCatalogSharing} />
  const project = { ...organizationProject, configs: [...organizationProject.configs.filter(item => item.spaceId !== config.spaceId), config] }
  return <div className="organization-status-settings"><p className="team-muted">新空间使用组织的默认任务配置。在此新增的状态可按空间和任务类型启用。</p>
    {attachNotice && <FeedbackNotice message={attachNotice} />}<ProjectSettings key={category} context={{ project, snapshot, pending: action.pending, error: action.error, mutate }} space={space} initialCategory={category} fixedCategory organizationDefaults openStatusUsage={setUsageStatusId} deleteStatus={writable && snapshot.workspace.supportsOrganizationStatusDelete ? id => setDeleteStatus(config.statuses.find(status => status.id === id)) : undefined} attachStatus={writable && snapshot.workspace.supportsOrganizationStatusAttach ? (id, created, mode) => setAttachStatus({id,created,mode}) : undefined} />
    {usageStatusId && config.statuses.find(status => status.id === usageStatusId) && <OrganizationStatusUsageDialog
      statusName={config.statuses.find(status => status.id === usageStatusId)!.name}
      groups={organizationStatusUsage(organizationProject, snapshot.workspace.spaces, usageStatusId)} openType={openType} close={() => setUsageStatusId(undefined)} />}
    {deleteStatus && <OrganizationStatusDeleteDialog api={api} initial={deleteStatus} latest={config.statuses.find(status => status.id === deleteStatus.id)} deleted={() => setAttachNotice(`已移除状态「${deleteStatus.name}」。`)} close={() => setDeleteStatus(undefined)} />}
    {attachStatus && attachStatus.mode !== 'sync' && config.statuses.find(status => status.id === attachStatus.id) && <OrganizationStatusAttachDialog mode={attachStatus.mode} api={api} snapshot={snapshot} project={organizationProject} status={config.statuses.find(status => status.id === attachStatus.id)!} created={attachStatus.created} attached={count => setAttachNotice(attachStatus.mode === 'detach' ? `已移除 ${count} 个类型绑定。` : `新增 ${count} 个绑定；已选类型的状态范围已更新。`)} close={() => setAttachStatus(undefined)} />}
    {attachStatus?.mode === 'sync' && config.statuses.find(status => status.id === attachStatus.id) && <OrganizationStatusSyncDialog api={api} snapshot={snapshot} project={organizationProject} status={config.statuses.find(status => status.id === attachStatus.id)!} synced={count => setAttachNotice(`已同步 ${count} 个空间。`)} close={() => setAttachStatus(undefined)} />}
  </div>
}
