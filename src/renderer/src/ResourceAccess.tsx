import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import type { Visibility } from '../../shared/workspace-access'
import { useUiLanguage } from './ui-language'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Combobox } from './ui-kit/Combobox'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select, SelectField } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Archive, ChevronDown, Link2, Lock, Plus, Search, UsersRound } from './ui-kit/icons'
import type { BuiltInAssistantAccess, Conversation, ConversationWorkStatus } from '../../shared/assistant'
import { inheritedFields } from '../../shared/workspace'
import type { AgentDuplicationReceipt, AgentGrant, AgentPermission, InheritedField } from '../../shared/workspace'
import { AccountAvatar } from './AccountAvatar'
import { Modal } from './Modal'
import { ResourceForwardDialog } from './ResourceForwardDialog'
import { SpaceMark } from './SpaceMark'
import { TeamError } from './TeamPage'
import { useWorkspaceAction } from './workspace-ui'

type ResourceProps = { api: AssistantApi; snapshot: Snapshot; close: () => void }
const inheritanceLabels: Record<InheritedField, string> = {
  description: '简介', avatar: '头像', instructions: '指令', access: '执行权限', modelId: '模型', timeoutMinutes: '运行时间',
}

function AgentAccessModalBody({
  api,
  snapshot,
  ownerId,
  initialSpaceId,
  initialVisibility,
  initialGrants,
  initialClone,
  initialVariant,
  initialAllowCloneEnv = false,
  initialAllowVariantEnv = true,
  canEdit,
  canChangeSpace,
  canTransferOwner,
  isVariant = false,
  inherited,
  onInheritField,
  onTransferOwner,
  onSave,
  close,
}: {
  api: AssistantApi
  snapshot: Snapshot
  ownerId: string
  initialSpaceId: string
  initialVisibility: Visibility
  initialGrants: AgentGrant[]
  initialClone: AgentPermission
  initialVariant: AgentPermission
  initialAllowCloneEnv?: boolean
  initialAllowVariantEnv?: boolean
  canEdit: boolean
  canChangeSpace: boolean
  canTransferOwner: boolean
  isVariant?: boolean
  inherited?: InheritedField[]
  onInheritField?: (field: InheritedField) => Promise<void>
  onTransferOwner?: (accountId: string) => Promise<void>
  onSave: (values: {
    spaceId: string
    visibility: Visibility
    grants: AgentGrant[]
    clone: AgentPermission
    variant: AgentPermission
    allowCloneEnv: boolean
    allowVariantEnv: boolean
  }) => Promise<void>
  close: () => void
}) {
  const { t } = useUiLanguage()
  const [spaceId, setSpaceId] = useState(initialSpaceId)
  const [visibility, setVisibility] = useState<Visibility>(initialVisibility)
  const [grants, setGrants] = useState<AgentGrant[]>(initialGrants)
  const [clone, setClone] = useState<AgentPermission>(initialClone)
  const [variant, setVariant] = useState<AgentPermission>(initialVariant)
  const [allowCloneEnv, setAllowCloneEnv] = useState(initialAllowCloneEnv)
  const [allowVariantEnv, setAllowVariantEnv] = useState(initialAllowVariantEnv)
  const [memberSearch, setMemberSearch] = useState('')
  const [memberPickerOpen, setMemberPickerOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [ownerTarget, setOwnerTarget] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const { pending, error, run } = useWorkspaceAction()

  const spaces = snapshot.workspace.spaces.filter(space => space.id === initialSpaceId || (!space.archived && space.role && space.role !== 'guest'))
  const selectedSpace = spaces.find(space => space.id === spaceId) ?? spaces[0]
  const members = selectedSpace?.members ?? []
  const owner = snapshot.workspace.members.find(member => member.id === ownerId)
    ?? (snapshot.account.current?.id === ownerId ? { id: ownerId, name: snapshot.account.current.name, avatarRevision: snapshot.account.current.avatarRevision } : undefined)
  const transferCandidates = members.filter(member => member.id !== ownerId)

  const grantedIds = new Set(grants.map(grant => grant.accountId))
  const listedMembers = [
    ...(owner ? [{ id: owner.id, name: owner.name, avatarRevision: owner.avatarRevision, isOwner: true as const }] : []),
    ...grants
      .filter(grant => grant.accountId !== ownerId)
      .map(grant => {
        const orgMember = snapshot.workspace.members.find(member => member.id === grant.accountId)
        const spaceMember = members.find(member => member.id === grant.accountId)
        const person = orgMember ?? spaceMember
        return person ? { id: person.id, name: person.name, avatarRevision: orgMember?.avatarRevision, isOwner: false as const, permission: grant.permission } : null
      })
      .filter((item): item is NonNullable<typeof item> => item !== null),
  ]

  const memberQuery = memberSearch.trim().toLowerCase()
  const addableMembers = members.filter(member =>
    member.id !== ownerId && !grantedIds.has(member.id) && member.name.toLowerCase().includes(memberQuery),
  )

  function setGrant(accountId: string, permission: AgentPermission | '') {
    const rest = grants.filter(grant => grant.accountId !== accountId)
    setGrants(permission ? [...rest, { accountId, permission }] : rest)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    void run(async () => {
      await onSave({
        spaceId: selectedSpace?.id ?? spaceId,
        visibility,
        grants: grants.filter(grant => grant.accountId !== ownerId && members.some(member => member.id === grant.accountId)),
        clone,
        variant,
        allowCloneEnv,
        allowVariantEnv,
      })
      close()
    })
  }

  return <Modal title={t('可见性与成员权限', 'Visibility & member permissions')} className="agent-access-dialog" onClose={() => { if (!pending) close() }}>
    <form className="agent-access-form" onSubmit={submit}>
      <div className="agent-access-scroll">
      <div className="agent-access-section">
        <span className="agent-access-label">{t('所有者', 'Owner')}</span>
        <div className="agent-access-owner-row">
          {owner && <AccountAvatar api={api} snapshot={snapshot} person={owner} size={22} />}
          <strong>{owner?.name ?? snapshot.accountName}</strong>
          {canTransferOwner && onTransferOwner && transferCandidates.length > 0 ? (
            <Button type="button" variant="outline" size="xs" disabled={pending} onClick={() => setTransferOpen(value => !value)}>
              {t('转让', 'Transfer')}
            </Button>
          ) : (
            <Button type="button" variant="outline" size="xs" disabled title={t('暂无其他可转让的空间成员', 'No other space members available for transfer')}>
              {t('转让', 'Transfer')}
            </Button>
          )}
        </div>
        {transferOpen && canTransferOwner && onTransferOwner && transferCandidates.length > 0 && (
          <div className="agent-access-transfer-row">
            <Select aria-label={t('新的 Agent 所有者', 'New agent owner')} value={ownerTarget} onChange={event => setOwnerTarget(event.target.value)}>
              <option value="">{t('选择成员', 'Select member')}</option>
              {transferCandidates.map(member => <option value={member.id} key={member.id}>{member.name}</option>)}
            </Select>
            <Button type="button" variant="primary" size="xs" disabled={!ownerTarget || pending} onClick={() => void run(async () => {
              await onTransferOwner(ownerTarget)
              close()
            })}>{t('确认转让', 'Confirm')}</Button>
          </div>
        )}
      </div>

      <fieldset className="agent-access-fieldset" disabled={pending || !canEdit}>
        <div className="agent-access-section">
          <span className="agent-access-label">{t('空间', 'Space')}</span>
          <SelectField
            aria-label={t('空间', 'Space')}
            value={selectedSpace?.id ?? ''}
            placeholder={t('请选择空间', 'Select space')}
            disabled={!canChangeSpace || !spaces.length}
            onValueChange={next => { setSpaceId(next); setGrants([]) }}
            options={spaces.map(space => ({
              value: space.id,
              label: space.name,
              leading: <SpaceMark icon={space.icon} visibility={space.visibility} size={15} />,
            }))}
          />
        </div>

        <div className="agent-access-section">
          <span className="agent-access-label">{t('可见性', 'Visibility')}</span>
          <SelectField
            aria-label={t('可见性', 'Visibility')}
            value={visibility}
            onValueChange={next => setVisibility(next as Visibility)}
            options={[
              {
                value: 'private',
                label: t('私有', 'Private'),
                description: t('仅受邀成员可以使用和对话', 'Only invited members can use and chat'),
                leading: <Lock size={15} aria-hidden="true" />,
              },
              {
                value: 'public',
                label: t('公开', 'Public'),
                description: t('空间所有成员都可以使用和对话', 'All space members can use and chat'),
                leading: <UsersRound size={15} aria-hidden="true" />,
              },
            ]}
          />
        </div>

        <div className="agent-access-section">
          <span className="agent-access-label">{t(`可用成员 (${listedMembers.length})`, `Members (${listedMembers.length})`)}</span>
          <div className="agent-access-member-list">
            {listedMembers.map(member => (
              <div className="agent-access-member-row" key={member.id}>
                <AccountAvatar api={api} snapshot={snapshot} person={member} size={22} />
                <span className="agent-access-member-name">
                  <strong>{member.name}</strong>
                  {member.isOwner && <span className="team-tag">{t('所有者', 'Owner')}</span>}
                </span>
                {member.isOwner ? (
                  <span className="agent-access-member-role">{t('可管理', 'Manage')}</span>
                ) : (
                  <Select aria-label={`${member.name}的 Agent 权限`} value={member.permission} onChange={event => setGrant(member.id, event.target.value as AgentPermission | '')}>
                    <option value="use">{t('可使用', 'Use')}</option>
                    <option value="manage">{t('可管理', 'Manage')}</option>
                    <option value="">{t('移除', 'Remove')}</option>
                  </Select>
                )}
              </div>
            ))}
          </div>
          <Popover open={memberPickerOpen} onOpenChange={open => { setMemberPickerOpen(open); if (!open) setMemberSearch('') }}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="agent-access-add-member">
                <Plus size={14} aria-hidden="true" />{t('添加成员', 'Add member')}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="agent-access-member-popover">
              <label className="agent-access-member-search">
                <Search size={14} aria-hidden="true" />
                <Input value={memberSearch} placeholder={t('搜索空间成员…', 'Search space members…')} aria-label={t('搜索空间成员', 'Search space members')} onChange={event => setMemberSearch(event.target.value)} />
              </label>
              <div className="agent-access-member-results">
                {addableMembers.length ? addableMembers.map(member => (
                  <Button key={member.id} type="button" variant="ghost" size="sm" className="agent-access-member-pick" onClick={() => {
                    setGrant(member.id, 'use')
                    setMemberPickerOpen(false)
                    setMemberSearch('')
                  }}>
                    <AccountAvatar api={api} snapshot={snapshot} person={member} size={20} />
                    <span>{member.name}</span>
                  </Button>
                )) : <p className="agent-access-member-empty">{memberQuery ? t('没有匹配的成员', 'No matching members') : t('所有空间成员均已添加', 'All space members are already added')}</p>}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="agent-access-advanced">
          <CollapsibleTrigger className="agent-access-advanced-trigger">
            <span>{t('高级设置', 'Advanced settings')}</span>
            <ChevronDown size={15} className="agent-access-advanced-chevron" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="agent-access-advanced-body">
              <div className="agent-access-advanced-row">
                <span>{t('谁可以克隆该 Agent', 'Who can clone this agent')}</span>
                <Select aria-label={t('谁可以克隆该 Agent', 'Who can clone this agent')} value={clone} onChange={event => setClone(event.target.value as AgentPermission)}>
                  <option value="use">{t('可使用者', 'Users')}</option>
                  <option value="manage">{t('可管理者', 'Managers')}</option>
                </Select>
              </div>
              {!isVariant && <div className="agent-access-advanced-row">
                <span>{t('谁可以创建该 Agent 的分身', 'Who can create variants of this agent')}</span>
                <Select aria-label={t('谁可以创建该 Agent 的分身', 'Who can create variants of this agent')} value={variant} onChange={event => setVariant(event.target.value as AgentPermission)}>
                  <option value="use">{t('可使用者', 'Users')}</option>
                  <option value="manage">{t('可管理者', 'Managers')}</option>
                </Select>
              </div>}
              <div className="agent-access-advanced-row">
                <span>{t('其他人克隆时允许克隆环境变量', 'Allow cloning env vars for others')}</span>
                <Select aria-label={t('其他人克隆时允许克隆环境变量', 'Allow cloning env vars for others')} value={allowCloneEnv ? 'allow' : 'deny'} onChange={event => setAllowCloneEnv(event.target.value === 'allow')}>
                  <option value="deny">{t('不允许', 'Not allowed')}</option>
                  <option value="allow">{t('允许', 'Allowed')}</option>
                </Select>
              </div>
              <div className="agent-access-advanced-row">
                <span>{t('其他人创建分身时允许继承环境变量', 'Allow inheriting env vars in variants')}</span>
                <Select aria-label={t('其他人创建分身时允许继承环境变量', 'Allow inheriting env vars in variants')} value={allowVariantEnv ? 'allow' : 'deny'} onChange={event => setAllowVariantEnv(event.target.value === 'allow')}>
                  <option value="allow">{t('允许', 'Allowed')}</option>
                  <option value="deny">{t('不允许', 'Not allowed')}</option>
                </Select>
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </fieldset>

      {canEdit && isVariant && onInheritField && <Collapsible className="team-details"><CollapsibleTrigger>分身继承</CollapsibleTrigger><CollapsibleContent>
        <div className="team-inline">
          {inheritedFields.map(field => <Button type="button" className="secondary-button" key={field}
            disabled={pending || inherited?.includes(field)} onClick={() => void run(() => onInheritField(field))}>
            {inheritanceLabels[field]} · {inherited?.includes(field) ? '继承中' : '恢复继承'}
          </Button>)}
        </div>
      </CollapsibleContent></Collapsible>}

      <TeamError error={error} />
      </div>
      <footer className="agent-access-footer">
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        {canEdit && <Button type="submit" variant="primary" size="sm" disabled={pending}>{t('保存', 'Save')}</Button>}
      </footer>
    </form>
  </Modal>
}

export function AgentAccessDialog({ api, snapshot, agent, close }: ResourceProps & { agent: Snapshot['agents'][number] }) {
  const auth = agent.authorization
  const policy = auth.policy!
  const actor = snapshot.account.current?.id
  const current = snapshot.workspace.spaces.find(space => space.id === auth.spaceId)
  const canEdit = !auth.archived && !current?.archived

  return <AgentAccessModalBody
    api={api}
    snapshot={snapshot}
    ownerId={auth.ownerId}
    initialSpaceId={auth.spaceId}
    initialVisibility={auth.visibility}
    initialGrants={policy.grants}
    initialClone={policy.clone}
    initialVariant={policy.variant}
    canEdit={canEdit}
    canChangeSpace={actor === auth.ownerId}
    canTransferOwner={actor === auth.ownerId && !current?.archived}
    isVariant={auth.isVariant}
    inherited={policy.inherited}
    onInheritField={async field => {
      await api.workspaceCommand({ type: 'agent.inherit', id: agent.id, fields: [field] })
    }}
    onTransferOwner={async accountId => {
      await api.workspaceCommand({ type: 'agent.transfer', id: agent.id, accountId })
    }}
    onSave={async ({ spaceId, visibility, grants, clone, variant }) => {
      await api.workspaceCommand({
        type: 'agent.policy', id: agent.id, spaceId, visibility, grants, clone, variant,
      })
    }}
    close={close}
  />
}

export function BuiltInAssistantAccessDialog({ api, snapshot, close }: ResourceProps) {
  const saved = snapshot.builtInAssistantSettings?.access
  const writableSpaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role && space.role !== 'guest')
  const defaultSpaceId = saved?.spaceId && snapshot.workspace.spaces.some(space => space.id === saved.spaceId)
    ? saved.spaceId
    : writableSpaces[0]?.id ?? snapshot.workspace.spaces[0]?.id ?? ''
  const ownerId = snapshot.account.current?.id ?? ''

  return <AgentAccessModalBody
    api={api}
    snapshot={snapshot}
    ownerId={ownerId}
    initialSpaceId={defaultSpaceId}
    initialVisibility={saved?.visibility ?? 'private'}
    initialGrants={saved?.grants ?? []}
    initialClone={saved?.clone ?? 'use'}
    initialVariant={saved?.variant ?? 'use'}
    initialAllowCloneEnv={saved?.allowCloneEnv ?? false}
    initialAllowVariantEnv={saved?.allowVariantEnv ?? true}
    canEdit={Boolean(api.setBuiltInAssistantSettings)}
    canChangeSpace={writableSpaces.length > 0}
    canTransferOwner={false}
    onSave={async values => {
      const next: BuiltInAssistantAccess = {
        spaceId: values.spaceId || undefined,
        visibility: values.visibility,
        grants: values.grants,
        clone: values.clone,
        variant: values.variant,
        allowCloneEnv: values.allowCloneEnv,
        allowVariantEnv: values.allowVariantEnv,
      }
      await api.setBuiltInAssistantSettings?.({ access: next })
    }}
    close={close}
  />
}

export function DuplicateAgentDialog({ api, snapshot, agent, variant, close, created }: ResourceProps & {
  agent: Snapshot['agents'][number]; variant: boolean; created: (receipt: AgentDuplicationReceipt) => void
}) {
  const { t } = useUiLanguage()
  const spaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role && space.role !== 'guest')
  const [spaceId, setSpaceId] = useState(spaces.find(space => space.id === agent.authorization.spaceId)?.id ?? spaces[0]?.id ?? '')
  const [name, setName] = useState(`${agent.name.slice(0, 42)} · 分身`)
  const canName = variant && snapshot.workspace.supportsVariantNaming === true
  const { pending, error, run } = useWorkspaceAction()
  return <Modal title={variant ? t('创建分身', 'Create variant') : t('克隆 Agent', 'Clone agent')} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (!spaceId || (canName && !name.trim())) return
      void run(async () => {
        const result = await api.workspaceCommand({ type: 'agent.duplicate', id: agent.id, spaceId, variant, ...(canName ? { name: name.trim() } : {}) })
        if (!result.id) throw new Error(t('服务未返回新 Agent 的标识，请先在目标空间查看。', 'The service did not return the new agent ID. Check the destination space.'))
        const receipt = result.duplicatedAgent ?? {
          id: result.id, spaceId, name: canName ? name.trim() : `${agent.name.slice(0, 42)} · ${variant ? '分身' : '副本'}`, variant,
        }
        close()
        created(receipt)
      })
    }}>
      <p className="team-muted">{variant ? t('未覆盖的配置会随原 Agent 更新。', 'Inherited settings follow the source agent.') : t('副本拥有独立的配置。', 'The copy has its own settings.')}</p>
      {canName && <label>{t('分身名称', 'Variant name')}<Input data-initial-focus required maxLength={48} value={name} onChange={event => setName(event.target.value)} /></label>}
      <label>{t('目标空间', 'Destination space')}<Select value={spaceId} onChange={event => setSpaceId(event.target.value)}>
        {!spaces.length && <option value="">{t('没有可创建 Agent 的空间', 'No space is available for creating agents')}</option>}
        {spaces.map(space => <option value={space.id} key={space.id}>{space.name}</option>)}
      </Select></label>
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button><Button className="team-primary" disabled={pending || !spaceId || (canName && !name.trim())}>{variant ? t('创建分身', 'Create variant') : t('创建', 'Create')}</Button></div>
    </form>
  </Modal>
}

export function RequestAgentDialog({ api, close }: { api: AssistantApi; close: () => void }) {
  const [id, setId] = useState('')
  const { pending, error, run } = useWorkspaceAction()
  return <Modal title="申请访问私有 Agent" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      void run(async () => { await api.workspaceCommand({ type: 'agent.request', id: id.trim() }); close() })
    }}>
      <label>Agent ID<Input data-initial-focus required value={id} maxLength={80} onChange={event => setId(event.target.value)} /></label>
      <TeamError error={error} />
      <div className="team-actions"><Button className="team-primary" disabled={pending}>提交申请</Button></div>
    </form>
  </Modal>
}

export function ConversationAccess({ api, snapshot, chat, close }: ResourceProps & { chat: Conversation }) {
  const { t } = useUiLanguage()
  const { ownerId, participants, archived, spaceId, canInvite, canManage, channelAgentMention } = chat.sharing
  const [title, setTitle] = useState(chat.title)
  const [status, setStatus] = useState('')
  const [share, setShare] = useState(false)
  const [memberAction, setMemberAction] = useState<'invite' | 'transfer'>()
  const [forwarding, setForwarding] = useState<'inbox' | 'conversation' | null>(null)
  const { pending, error, run } = useWorkspaceAction()
  const actor = snapshot.account.current?.id
  const space = snapshot.workspace.spaces.find(space => space.id === spaceId)
  const ownerName = snapshot.workspace.members.find(member => member.id === ownerId)?.name ?? t('已离开成员', 'Former member')
  const running = chat.turns.at(-1)?.state === 'starting' || chat.turns.at(-1)?.state === 'running' || chat.turns.at(-1)?.state === 'stopping'
  if (memberAction) return <ConversationMemberDialog api={api} snapshot={snapshot} chat={chat} mode={memberAction}
    close={() => setMemberAction(undefined)} sent={() => {
      if (memberAction === 'transfer') close()
      else setStatus(t('邀请已发到对方的收件箱。', 'Invitation sent to their inbox.'))
    }} />
  if (share) return <ShareDialog key={chat.id} api={api} snapshot={snapshot} chat={chat} close={() => setShare(false)} />
  if (forwarding === 'inbox') return <ResourceForwardDialog api={api} snapshot={snapshot} resource={{ kind: 'conversation', id: chat.id }}
    close={() => setForwarding(null)} sent={() => setStatus(t('已转发到对方的收件箱。', 'Forwarded to their inbox.'))} />
  if (forwarding === 'conversation') return <ConversationForwardDialog api={api} snapshot={snapshot} chat={chat}
    close={() => setForwarding(null)} sent={() => setStatus(t('已转发到所选会话。', 'Forwarded to the selected chat.'))} />
  return <Modal title={t('会话权限', 'Chat permissions')} className="team-dialog-wide" onClose={() => { if (!pending) close() }}>
    <div className="team-form">
      <div className="team-card team-row">
        <span className="team-row-icon">{participants.length ? <UsersRound size={16} /> : <Lock size={16} />}</span>
        <div><strong>{participants.length ? t('受邀成员可访问', 'Invited members can access') : t('仅所有者可访问', 'Only the owner can access')}</strong><small>{ownerName} · {space?.name ?? t('小助手', 'Assistant')}{archived && ' · 已归档'}</small></div>
      </div>
      {canManage && <form className="team-inline" onSubmit={event => {
        event.preventDefault()
        void run(async () => { await api.workspaceCommand({ type: 'chat.update', id: chat.id, title }); setStatus(t('会话名称已更新。', 'Chat name updated.')) })
      }}>
        <Input aria-label={t('会话名称', 'Chat name')} value={title} required maxLength={120} onChange={event => setTitle(event.target.value)} />
        <Button className="secondary-button" disabled={pending || title.trim() === chat.title}>{t('重命名', 'Rename')}</Button>
      </form>}
      {!!participants.length && <div className="team-card team-list">
        {participants.map(id => <div key={id} className="team-row">
          <div><strong>{snapshot.workspace.members.find(member => member.id === id)?.name ?? t('成员', 'Member')}{id === actor && '（我）'}</strong></div>
          {(canManage || id === actor) && <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
            await api.workspaceCommand({ type: 'chat.remove', id: chat.id, accountId: id })
            if (id === actor) close()
          })}>{id === actor ? t('退出会话', 'Leave chat') : t('移除', 'Remove')}</Button>}
        </div>)}
      </div>}
      {!archived && !channelAgentMention && <div className="team-inline">
        {canInvite && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setMemberAction('invite')}>{t('邀请加入', 'Invite')}</Button>}
        {canManage && <Button type="button" className="secondary-button" disabled={pending || running} onClick={() => setMemberAction('transfer')}>{t('转让会话', 'Transfer chat')}</Button>}
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => setForwarding('conversation')}>{t('转发至会话', 'Forward to chat')}</Button>
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => setForwarding('inbox')}>{t('转发到成员收件箱', 'Forward to member inbox')}</Button>
      </div>}
      {canManage && <div className="team-actions">
        {!channelAgentMention && <Button type="button" className="secondary-button" onClick={() => setShare(true)} disabled={!chat.turns.some(turn => turn.state === 'completed') || pending}><Link2 size={15} />{t('分享已完成消息', 'Share completed messages')}</Button>}
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
          await api.workspaceCommand({ type: 'chat.update', id: chat.id, archived: !archived }); close()
        })}><Archive size={15} />{archived ? t('恢复会话', 'Restore chat') : t('归档会话', 'Archive chat')}</Button>
      </div>}
      <TeamError error={error} />
      {status && <FeedbackNotice message={status} />}
    </div>
  </Modal>
}

export function ConversationMemberDialog({ api, snapshot, chat, mode, crewMembers, close, sent }: ResourceProps & {
  chat: Conversation; mode: 'invite' | 'transfer'; crewMembers?: readonly string[]; sent?: () => void
}) {
  const { t } = useUiLanguage()
  const [accountId, setAccountId] = useState('')
  const [note, setNote] = useState('')
  const { pending, error, run } = useWorkspaceAction()
  const actor = snapshot.account.current?.id
  const { ownerId, participants, spaceId } = chat.sharing
  const members = spaceId ? snapshot.workspace.spaces.find(space => space.id === spaceId)?.members ?? [] :
    snapshot.workspace.members.filter(member => member.role !== 'guest' || snapshot.workspace.spaces.some(space =>
      !!space.role && space.members?.some(person => person.id === member.id) && space.members.some(person => person.id === ownerId)))
  const eligible = members.filter(member => member.id !== actor && member.id !== ownerId &&
    (mode === 'transfer' || !participants.includes(member.id)) && (!crewMembers || crewMembers.includes(member.id)))
  const label = crewMembers ? t('邀请小队成员加入会话', 'Invite crew members to chat') : mode === 'invite' ? t('邀请成员', 'Invite members') : t('转让会话', 'Transfer chat')
  const valid = eligible.some(member => member.id === accountId)
  const action = mode === 'transfer' ? t('确认转让', 'Confirm transfer') : t('发送邀请', 'Send invitation')
  const emptyText = eligible.length ? t('没有匹配的成员。', 'No matching members.') : crewMembers ? t('没有可邀请的小队成员。', 'No crew members available to invite.') :
    mode === 'transfer' ? t('没有可转让的成员。', 'No members available for transfer.') : t('没有可邀请的成员。', 'No members available to invite.')
  const privateAgent = crewMembers && snapshot.agents.some(agent => agent.id === chat.agent?.id && agent.authorization.visibility === 'private')

  return <Modal title={label} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (pending || !valid) return
      void run(async () => {
        await api.workspaceCommand(mode === 'invite' ? { type: 'chat.invite', id: chat.id, accountId, note } :
          { type: 'chat.transfer', id: chat.id, accountId, note })
        sent?.()
        close()
      })
    }} onKeyDown={event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.currentTarget.requestSubmit()
      }
    }}>
      <p className="team-muted">{mode === 'transfer' ? t('对方将成为会话的所有者，并在收件箱收到通知。', 'They will become the chat owner and receive an inbox notification.') : t('成员可从收件箱接受会话邀请。', 'Members can accept the invitation from their inbox.')}</p>
      {privateAgent && <p className="team-muted">{t('接受邀请也会授予此会话所用私有 Agent 的使用权限。', 'Accepting also grants access to the private Agent used by this chat.')}</p>}
      <Combobox label={t('选择成员', 'Select member')} placeholder={t('选择成员', 'Select member')} value={valid ? accountId : ''} onValueChange={setAccountId} disabled={pending}
        searchPlaceholder={t('按名称搜索', 'Search by name')} emptyText={emptyText} groups={[{ options: eligible.map(member => ({ value: member.id, label: member.name })) }]} />
      <label>{t('说明（选填）', 'Note (optional)')}<Textarea rows={3} maxLength={300} value={note} onChange={event => setNote(event.target.value)} /></label>
      <TeamError error={error} />
      <div className="team-actions">
        <Button type="button" className="secondary-button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" className="team-primary" aria-label={action} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={pending || !valid}>
          {action} <kbd>Ctrl+Enter</kbd>
        </Button>
      </div>
    </form>
  </Modal>
}

export function ConversationStatusDialog({ api, chat, close }: { api: AssistantApi; chat: Conversation; close: () => void }) {
  const { t } = useUiLanguage()
  const { pending, error, run } = useWorkspaceAction()
  function mark(workStatus: ConversationWorkStatus | null) {
    void run(async () => {
      await api.workspaceCommand({ type: 'chat.update', id: chat.id, workStatus })
      close()
    })
  }
  return <Modal title={t('会话工作状态', 'Chat work status')} onClose={() => { if (!pending) close() }}>
    <div className="team-form">
      <Button type="button" className="secondary-button" disabled={pending || chat.sharing.workStatus === 'completed'} onClick={() => mark('completed')}>{t('标记为已完成', 'Mark completed')}</Button>
      <Button type="button" className="secondary-button" disabled={pending || chat.sharing.workStatus === 'discarded'} onClick={() => mark('discarded')}>{t('标记为已废弃', 'Mark discarded')}</Button>
      <Button type="button" className="secondary-button" disabled={pending || !chat.sharing.workStatus} onClick={() => mark(null)}>{t('移除状态标记', 'Remove status')}</Button>
      <TeamError error={error} />
    </div>
  </Modal>
}

export function ConversationForwardDialog({ api, snapshot, chat, close, sent }: ResourceProps & { chat: Conversation; sent?: () => void }) {
  const { t } = useUiLanguage()
  const [targetId, setTargetId] = useState('')
  const [note, setNote] = useState('')
  const { pending, error, run } = useWorkspaceAction()
  const sourceReaders = new Set([chat.sharing.ownerId, ...chat.sharing.participants])
  const destinations = snapshot.conversations.filter(target => target.id !== chat.id
    && target.sharing.canSend && !target.sharing.archived
    && [target.sharing.ownerId, ...target.sharing.participants].every(id => sourceReaders.has(id)))
  const canSend = destinations.some(target => target.id === targetId)

  return <Modal title={t('转发至会话', 'Forward to chat')} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (!canSend) return
      void run(async () => {
        await api.workspaceCommand({ type: 'chat.forwardTo', id: chat.id, targetId, note })
        sent?.()
        close()
      })
    }}>
      <label>{t('目标会话', 'Destination chat')}<Select data-initial-focus required value={targetId} onChange={event => setTargetId(event.target.value)}>
        <option value="">{t('选择会话', 'Select chat')}</option>
        {destinations.map(target => <option key={target.id} value={target.id}>{target.title}</option>)}
      </Select></label>
      {destinations.length === 0 && <p className="team-muted">{t('需要一个所有参与者都能访问原会话的目标会话。', 'All participants in the destination chat must be able to access the source.')}</p>}
      <label>{t('说明（选填）', 'Note (optional)')}<Textarea rows={3} value={note} maxLength={300} onChange={event => setNote(event.target.value)} /></label>
      <TeamError error={error} />
      <div className="team-actions"><Button className="team-primary" disabled={pending || !canSend}>{t('转发', 'Forward')}</Button></div>
    </form>
  </Modal>
}

function ShareDialog({ api, snapshot, chat, close }: ResourceProps & { chat: Conversation }) {
  const { t } = useUiLanguage()
  const turns = chat.turns.filter(turn => turn.state === 'completed')
  const [selected, setSelected] = useState<string[]>([])
  const [visibility, setVisibility] = useState<'organization' | 'link'>('organization')
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [revoked, setRevoked] = useState(false)
  const { pending, error, run } = useWorkspaceAction()
  const server = snapshot.account.server
  return <Modal title={t('分享会话快照', 'Share chat snapshot')} className="team-dialog-wide" onClose={() => { if (!pending) close() }}>
    <div className="team-form">
      {code ? <><label>{visibility === 'link' ? t('公开链接', 'Public link') : t('组织内分享码', 'Organization share code')}
        <Input readOnly value={code} onFocus={event => event.currentTarget.select()} /></label>
        <Button type="button" className="team-primary" onClick={() => void run(async () => { await api.copyText(code); setCopied(true) })}>{copied ? t('已复制', 'Copied') : t('复制', 'Copy')}</Button>
      </> : <>
        <label>{t('访问范围', 'Access')}<Select value={visibility} onChange={event => setVisibility(event.target.value as typeof visibility)}>
          <option value="organization">{t('仅组织成员', 'Organization members only')}</option>{server && <option value="link">{t('持有链接的任何人', 'Anyone with the link')}</option>}
        </Select></label>
        <div className="team-options share-turn-list">{turns.map(turn => <label key={turn.id} className="team-checkbox" title={turn.prompt}>
          <Checkbox checked={selected.includes(turn.id)} onCheckedChange={checked =>
            setSelected(checked === true ? [...selected, turn.id] : selected.filter(id => id !== turn.id))} />
          <span>{turn.prompt}</span>
        </label>)}</div>
        <p className="team-muted">快照包含所选提问和回复文本。创建后的新消息不会同步到快照。</p>
        <Button type="button" className="team-primary" disabled={!selected.length || pending} onClick={() => void run(async () => {
          const result = await api.workspaceCommand({ type: 'chat.share', id: chat.id, turnIds: selected, visibility })
          if (result.code) setCode(visibility === 'link' && server ? `${server}/share/${result.code}` : result.code)
          setRevoked(false)
        })}>{t('创建分享', 'Create share')}</Button>
      </>}
      <TeamError error={error} />
      <Button type="button" className="secondary-button" disabled={pending || revoked} onClick={() => void run(async () => {
        await api.workspaceCommand({ type: 'chat.unshare', id: chat.id }); setRevoked(true); setCode(''); setCopied(false)
      })}>{revoked ? '已取消全部分享' : '取消此会话的全部分享'}</Button>
    </div>
  </Modal>
}
