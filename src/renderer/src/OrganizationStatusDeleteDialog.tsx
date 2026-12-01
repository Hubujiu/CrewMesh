import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import type { TaskStatus } from '../../shared/project'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { useWorkspaceAction } from './workspace-ui'

export function OrganizationStatusDeleteDialog({ api, initial, latest, close, deleted }: { api: AssistantApi; initial: TaskStatus; latest?: TaskStatus; close: () => void; deleted: () => void }) {
  const [baseline, setBaseline] = useState(initial)
  const action = useWorkspaceAction()
  const stale = !latest || (latest.revision ?? 0) !== (baseline.revision ?? 0)
  return <Modal title="移除组织状态" onClose={() => { if (!action.pending) close() }}>
    <p>确定移除组织状态「{baseline.name}」？仍有绑定、引用，或涉及不可管理的空间时，服务将拒绝操作。已解除绑定的独立空间状态会保留。</p>
    {stale && <p className="team-error" role="alert" data-feedback="error">{latest ? '状态已变化，重新载入后才能移除。' : '状态已移除或不可访问。'}</p>}
    {action.error && <p className="team-error" role="alert" data-feedback="error">{action.error}</p>}
    <div className="team-actions">{stale && latest && <Button type="button" variant="outline" disabled={action.pending} onClick={() => setBaseline(latest)}>重新载入</Button>}
      <Button type="button" variant="outline" disabled={action.pending} onClick={close}>取消</Button>
      <Button type="button" variant="destructive" disabled={action.pending || stale} onClick={() => void action.run(async () => { await api.workspaceCommand({type:'organization.statusDelete', statusId:baseline.id, ifSourceRevision:baseline.revision ?? 0}); deleted(); close() })}>移除状态</Button>
    </div>
  </Modal>
}
