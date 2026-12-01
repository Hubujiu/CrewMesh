import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { MachineAccessSettings, MachineVisibility, TeamMachine } from '../../shared/machines'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Combobox } from './ui-kit/Combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { ChevronDown, Globe2, Layers, Lock } from './ui-kit/icons'
import './machine-information.css'

export const machineVisibilityNames: Record<MachineVisibility, string> = { private: '私有', organization: '组织', space: '空间' }

const visibilityOptions = [
  { value: 'private', label: machineVisibilityNames.private, description: '仅所有者可见', leading: <Lock size={15} aria-hidden="true" /> },
  { value: 'organization', label: machineVisibilityNames.organization, description: '允许组织的成员可见', leading: <Globe2 size={15} aria-hidden="true" /> },
  { value: 'space', label: machineVisibilityNames.space, description: '所选空间的成员可见', leading: <Layers size={15} aria-hidden="true" /> },
]

function InfoRow({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return <div className="machine-info-row">
    <div className="machine-info-label"><strong>{label}</strong>{description && <small>{description}</small>}</div>
    <div className="machine-info-value">{children}</div>
  </div>
}

export function MachineInformation({ api, snapshot, machine, connectAction, operatingSystem, timeZone, hardware }: {
  api: AssistantApi; snapshot: Snapshot; machine?: TeamMachine; connectAction?: ReactNode
  operatingSystem?: string; timeZone?: string; hardware?: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<string[]>()
  const busyRef = useRef(false)
  const spaceField = useId()
  const workspace = snapshot.workspace
  const organizations = workspace.organizations.filter(item => item.role !== 'guest')
  const currentOrganization = workspace.organizations.find(item => item.id === workspace.organizationId)
  const canManage = machine?.canManage === true
  const wideScope = machine?.allowedOrganizationId !== undefined
  const canChooseSpaces = workspace.supportsMachineRegistration === true
  const allowedOrganization = wideScope ? machine.allowedOrganizationId : workspace.organizationId
  const spaces = (workspace.machineSharingSpaces ?? []).filter(space => allowedOrganization === null || space.organizationId === allowedOrganization)
  const selected = spaces.filter(space => machine?.spaceIds?.includes(space.id))
  const owner = !machine || canManage ? snapshot.account.current?.name ?? snapshot.accountName
    : workspace.members.find(member => member.id === machine.ownerId)?.name
  const visibility = machine?.visibility ?? 'private'

  async function save(settings: MachineAccessSettings) {
    if (!machine?.canManage || busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      await api.workspaceCommand({ type: 'machine.update', id: machine.id, ...settings })
      return true
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : '无法保存机器可见性，请重试。'); return false }
    finally { busyRef.current = false; setBusy(false) }
  }

  function chooseVisibility(value: string) {
    if (value === visibility) return
    if (value === 'space') { setError(''); setDraft(selected.map(space => space.id)) }
    else if (value === 'private' || value === 'organization') void save({ visibility: value })
  }

  return <section className="machine-drawer-section" aria-label="机器信息">
    <div className="machine-section-heading"><h3>机器信息</h3></div>
    <div className="machine-info-card">
      <InfoRow label="可见性" description="控制哪些成员可以查看这台机器。">
        <div className="machine-info-inline">
          {canManage ? <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" aria-label={`机器可见性，${machineVisibilityNames[visibility]}`} disabled={busy}>
                {machineVisibilityNames[visibility]}<ChevronDown size={14} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="machine-visibility-menu" align="end">
              <DropdownMenuRadioGroup value={visibility} onValueChange={chooseVisibility}>
                {(canChooseSpaces ? visibilityOptions : visibilityOptions.slice(0, 2)).map(option => <DropdownMenuRadioItem key={option.value} value={option.value}>
                  {option.leading}<span>{option.label}<small>{option.description}</small></span>
                </DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu> : <span>{machineVisibilityNames[visibility]}</span>}
          {connectAction}
        </div>
      </InfoRow>
      {(canManage || !machine) && <InfoRow label="允许的组织">
        {canManage && wideScope ? <Combobox label="允许的组织" value={allowedOrganization ?? 'all'}
          valueLabel="组织已不可用" searchPlaceholder="搜索组织…" align="end" matchTriggerWidth={false} disabled={busy}
          groups={[{ options: [{ value: 'all', label: '所有组织', description: '适用于所有者所属的组织' },
            ...organizations.map(organization => ({ value: organization.id, label: organization.name }))] }]}
          onValueChange={value => {
            const next = value === 'all' ? null : value
            if (next !== allowedOrganization) void save({ allowedOrganizationId: next })
          }} /> : <span>{currentOrganization?.name ?? '本机组织'}</span>}
      </InfoRow>}
      {canManage && visibility === 'space' && <InfoRow label="允许的空间" description={selected.map(space => space.name).join('、') || '请选择空间'}>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setError(''); setDraft(selected.map(space => space.id)) }}>选择空间</Button>
      </InfoRow>}
      {owner && <InfoRow label="所有者">{owner}</InfoRow>}
      {(operatingSystem || machine) && <InfoRow label="操作系统">{operatingSystem ?? `${machine!.platform} · ${machine!.architecture}`}</InfoRow>}
      {hardware && <InfoRow label="处理器与内存">{hardware}</InfoRow>}
      {(timeZone || machine?.timeZone) && <InfoRow label="时区">{timeZone ?? machine?.timeZone}</InfoRow>}
      {!!machine?.registeredAt && <InfoRow label="创建时间">{new Date(machine.registeredAt).toLocaleString()}</InfoRow>}
    </div>
    {error && !draft && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    {draft && <Modal title="选择可见空间" onClose={() => { if (!busy) { setDraft(undefined); setError('') } }}>
      {spaces.length ? <div className="machine-space-options">{spaces.map((space, index) => {
        const id = `${spaceField}-${index}`
        return <label key={space.id} htmlFor={id}>
          <Checkbox id={id} disabled={busy} checked={draft.includes(space.id)} onCheckedChange={checked => {
            setDraft(current => checked === true ? [...(current ?? []), space.id] : current?.filter(value => value !== space.id))
          }} />
          <span>{space.name}<small>{organizations.find(organization => organization.id === space.organizationId)?.name}</small></span>
        </label>
      })}</div> : <p className="machine-note">当前允许的组织中没有已加入的有效空间。</p>}
      {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(undefined); setError('') }}>取消</Button>
        <Button type="button" variant="primary" disabled={busy || !draft.length} onClick={() => {
          void save({ visibility: 'space', spaceIds: draft }).then(ok => { if (ok) setDraft(undefined) })
        }}>保存</Button>
      </div>
    </Modal>}
  </section>
}
