import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import type { Automation, AutomationTrigger } from '../../shared/operations'
import { defaultTaskStatuses, taskPriorityOptions, taskStatusLabel } from '../../shared/project'
import { Modal } from './Modal'
import { useTaskStatusLanguage } from './task-status-language'
import { Button } from './ui-kit/Button'
import { useWorkspaceAction } from './workspace-ui'
import './automation-controls.css'

export type AutomationStateChange = { id: string; enabled: boolean }

export function AutomationStateDialog({ api, change, rule, writable, close, complete }: {
  api: AssistantApi
  change: AutomationStateChange
  rule: Automation | undefined
  writable: boolean
  close: () => void
  complete: (rule: Automation, enabled: boolean) => void
}) {
  const { t } = useUiLanguage()
  const { pending, error, run } = useWorkspaceAction()
  const action = change.enabled ? t('恢复', 'Resume') : t('暂停', 'Pause')
  const allowed = writable && !!rule && rule.enabled !== change.enabled
  return <Modal className="automation-state-dialog" title={t(`${change.enabled ? '恢复' : '暂停'}自动化`, `${action} automation`)} onClose={() => { if (!pending) close() }}>
    {rule ? <p><strong>{rule.name}</strong></p> : null}
    <p className="team-muted">
      {!rule || !writable ? t('此规则已不可访问或没有修改权限。', 'This rule is unavailable or you cannot edit it.')
        : !allowed ? t(`规则已${change.enabled ? '恢复' : '暂停'}。`, `The rule is already ${change.enabled ? 'resumed' : 'paused'}.`)
        : change.enabled ? t('已启用的触发器会开始接收新事件，并按当前计划运行。', 'Enabled triggers will receive new events and run on schedule.')
        : t('计划和事件触发将停止，等待调度的事件会被清除。', 'Scheduled and event triggers will stop; queued events will be cleared.')}
    </p>
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    <div className="team-actions">
      <Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={close}>{allowed ? t('取消', 'Cancel') : t('关闭', 'Close')}</Button>
      {allowed && <Button type="button" className="team-primary" disabled={pending} onClick={() => void run(async () => {
        await api.workspaceCommand({ type: 'automation.enabled', id: change.id, enabled: change.enabled })
        complete(rule, change.enabled)
      })}>{pending ? t(`正在${change.enabled ? '恢复' : '暂停'}…`, change.enabled ? 'Resuming…' : 'Pausing…') : action}</Button>}
    </div>
  </Modal>
}

export function automationTriggerDescription(rule: Automation, snapshot: Snapshot, trigger: AutomationTrigger, locale: ReturnType<typeof useTaskStatusLanguage>, language: 'zh-CN' | 'en' = 'zh-CN') {
  const t = (zh: string, en: string) => language === 'en' ? en : zh
  if (trigger.type === 'daily') return t(`每天 ${trigger.time}（${trigger.zone}）`, `Daily at ${trigger.time} (${trigger.zone})`)
  if (trigger.type === 'webhook') return t('收到签名的外部请求', 'Signed external request')
  if (trigger.type === 'manual') return t('手动', 'Manual')
  const config = snapshot.workspace.project?.configs.find(item => item.spaceId === rule.spaceId)
  const status = trigger.type === 'task-status' && (config?.statuses ?? defaultTaskStatuses).find(item => item.id === trigger.status)
  const description = trigger.type === 'task-comment' ? t('任务有新评论', 'New task comment')
    : t(`任务变为「${status ? taskStatusLabel(status, locale) : '状态已不可用'}」`, `Task changes to ${status ? taskStatusLabel(status, locale) : 'unavailable status'}`)
  const filter = trigger.filter
  if (!filter) return description
  const members = snapshot.workspace.spaces.find(space => space.id === rule.spaceId)?.members ?? []
  const parts = [
    filter.typeId && '类型：' + (config?.types.find(item => item.id === filter.typeId)?.name ?? '已不可用'),
    filter.priority && '优先级：' + (taskPriorityOptions(config?.priorityLevels, filter.priority).find(([id]) => id === filter.priority)?.[1] ?? '已不可用'),
    filter.labelId && '标签：' + (config?.labels.find(item => item.id === filter.labelId)?.name ?? '已不可用'),
    filter.assigneeId && '处理人：' + (members.find(item => item.id === filter.assigneeId)?.name ?? '已不可用'),
  ].filter(Boolean)
  return [description, ...parts].join(' · ')
}

export function AutomationTriggerSummary({ rule, snapshot }: { rule: Automation; snapshot: Snapshot }) {
  const locale = useTaskStatusLanguage()
  const { language, t } = useUiLanguage()
  return <>{(rule.triggers ?? [rule.trigger]).map(trigger => automationTriggerDescription(rule, snapshot, trigger, locale, language)).join(t(' 或 ', ' or '))}</>
}
