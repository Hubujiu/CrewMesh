import type { Space } from '../../shared/workspace'
import type { TaskType } from '../../shared/project'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import './organization-status-usage.css'

export function OrganizationStatusUsageDialog({ statusName, groups, openType, close }: {
  statusName: string
  groups: { space: Space; types: TaskType[] }[]
  openType?: (spaceId: string, typeId?: string) => void
  close: () => void
}) {
  const bound = groups.filter(group => group.types.length)
  return <Modal title={`${statusName} · 任务类型`} onClose={close} className="organization-status-usage-dialog">
    <div className="organization-status-usage"><p className="team-muted">显示当前可访问空间中使用此状态的启用任务类型。</p>
      {bound.length ? bound.map(({ space, types }) => <section key={space.id}><h3>{space.name}</h3>
        <div className="organization-status-usage-types">{types.map(type => openType
          ? <Button key={type.id} type="button" variant="outline" onClick={() => { close(); openType(space.id, type.id) }}><TaskTypeIconMark {...type} />{type.name}</Button>
          : <span key={type.id}><TaskTypeIconMark {...type} />{type.name}</span>)}</div>
      </section>) : <p role="status">可见空间中没有使用此状态的启用任务类型。</p>}
      <div className="team-actions"><Button type="button" variant="outline" data-initial-focus onClick={close}>关闭</Button></div>
    </div>
  </Modal>
}
