import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useRef, useState } from 'react'
import type { OperationsView } from '../../shared/operations'
import { pendingAutomationRuns } from '../../shared/operations'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { useUiLanguage } from './ui-language'
import { useWorkspaceAction } from './workspace-ui'

type TriggererRule = NonNullable<OperationsView['triggererRules']>[number]

export function AutomationConsentList({ api, snapshot, spaceId }: { api: AssistantApi; snapshot: Snapshot; spaceId?: string | null }) {
  const { t } = useUiLanguage()
  const [review, setReview] = useState<TriggererRule>()
  const [notice, setNotice] = useState('')
  const origin = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const { pending, error, run } = useWorkspaceAction()
  const operations = snapshot.workspace.operations
  const rules = (operations?.triggererRules ?? []).filter(rule => !spaceId || rule.spaceId === spaceId)
  const queuedIds = new Set(pendingAutomationRuns(operations).map(run => run.id))
  const queueStatus = snapshot.localExecution.enabled === false ? t('本机执行已暂停，任务事件等待调度。', 'Local execution is paused. The task event is queued.')
    : snapshot.localExecution.policy?.allowWorkflows === false ? t('本机等待启用工作流执行。', 'Waiting for workflow execution to be enabled on this device.')
      : snapshot.codex.state !== 'ready' ? t('等待本机 Codex 就绪。', 'Waiting for Codex to become available on this device.')
        : t('任务事件等待调度。', 'The task event is queued.')
  const current = rules.find(rule => rule.id === review?.id)
  const stale = !!review && current?.revision !== review.revision

  function close() {
    setReview(undefined)
    requestAnimationFrame(() => {
      if (origin.current?.isConnected) origin.current.focus()
      else heading.current?.focus()
    })
  }

  function change() {
    if (!review || pending || (!review.accepted && stale)) return
    void run(async () => {
      await api.workspaceCommand({ type: 'automation.triggererConsent', id: review.id, ifRevision: review.revision, enabled: !review.accepted })
      setNotice(review.accepted ? t(`已撤回「${review.name}」的授权。`, `You revoked authorization for “${review.name}”.`)
        : t(`已允许「${review.name}」在你触发时运行。`, `“${review.name}” can now run when your actions trigger it.`))
      close()
    })
  }

  if (!rules.length && !review) return null
  return <section className="ops-triggerer-rules" aria-labelledby="triggerer-rules-heading">
    <h3 id="triggerer-rules-heading" ref={heading} tabIndex={-1}>{t('触发者规则', 'Rules you can trigger')}</h3>
    <p className="team-muted">{t('允许后，匹配的任务操作会以你的身份在本机运行此规则。', 'When you authorize a rule, matching task actions run it on your computer under your account.')}</p>
    <ul>{rules.map(rule => {
      const author = snapshot.workspace.members.find(member => member.id === rule.ownerId)
      const agent = snapshot.agents.find(agent => agent.id === rule.agentId)
      const queued = queuedIds.has(rule.id)
      const error = queued && snapshot.automationError?.ruleId === rule.id && snapshot.automationError.message
      return <li key={rule.id}>
        <span><strong>{rule.name}</strong><small>{author?.name ?? t('空间成员', 'Space member')} · {agent?.name ?? 'Agent'} · {rule.accepted ? t('已授权', 'Authorized') : t('待授权', 'Awaiting authorization')}</small>
          {queued && <span role="status" data-feedback="info">{queueStatus}</span>}
          {error && <span className="team-error" role="alert" data-feedback="error">{error}</span>}
        </span>
        <Button type="button" size="sm" variant="outline" disabled={pending}
          aria-label={rule.accepted ? t(`管理「${rule.name}」的授权`, `Manage authorization for ${rule.name}`) : t(`查看并授权「${rule.name}」`, `Review and authorize ${rule.name}`)} onClick={event => {
          origin.current = event.currentTarget
          setNotice('')
          setReview(rule)
        }}>{rule.accepted ? t('管理授权', 'Manage authorization') : t('查看并授权', 'Review and authorize')}</Button>
      </li>
    })}</ul>
    {notice && <FeedbackNotice message={notice} />}
    {review && <Modal title={t('自动化运行授权', 'Authorize automation')} onClose={() => { if (!pending) close() }}>
      <div className="team-form">
        <strong>{review.name}</strong>
        <p className="team-muted">{review.accepted ? t('撤回授权会取消此规则为你排队的任务事件。', 'Revoking authorization cancels the task events this rule has queued for you.')
          : t('请核对规则的运行指令。授权后，在你触发匹配的任务事件时，规则会在可用的本机客户端以只读权限运行。',
            'Review the instructions. Once authorized, the rule runs with read-only access on an available desktop client when your task actions match.')}</p>
        <p className="ops-triggerer-prompt" aria-label={t('规则运行指令', 'Rule instructions')}>{review.prompt}</p>
        {stale && <p className="team-error" role="alert" data-feedback="error">{t('规则已变更或不可用，请关闭后重新核对。', 'The rule changed or became unavailable. Close this dialog and review it again.')}</p>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions">
          <Button type="button" variant="outline" disabled={pending} data-initial-focus onClick={close}>{t('关闭', 'Close')}</Button>
          <Button type="button" variant={review.accepted ? 'outline' : 'primary'} disabled={pending || (!review.accepted && stale)} onClick={change}>
            {review.accepted ? t('撤回授权', 'Revoke authorization') : t('允许此规则以我的身份运行', 'Allow this rule to run under my account')}
          </Button>
        </div>
      </div>
    </Modal>}
  </section>
}
