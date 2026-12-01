import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import type { GitAuthorSettings } from '../../shared/assistant'
import { agentCoauthor, parseGitAuthorPolicy } from '../../shared/git-author'
import type { GitAuthorPolicy, GitAuthorRule } from '../../shared/git-author'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { useUiLanguage } from './ui-language'
import { useWorkspaceAction } from './workspace-ui'

type SourceOption<Source extends string> = readonly [Source, string]

function AuthorField<Source extends string>({ label, description, modes, rule, localValue, inherit, disabled, inputType = 'text', limit, change }: {
  label: string; description: string; modes: readonly [SourceOption<Source>, ...SourceOption<Source>[]]; rule?: GitAuthorRule<Source>
  localValue: string; inherit: boolean; disabled: boolean; inputType?: 'email' | 'text'; limit: number
  change: (rule: GitAuthorRule<Source> | undefined) => void
}) {
  const { t } = useUiLanguage()
  const value = rule?.source ?? (localValue ? 'legacy' : inherit ? 'inherit' : modes[0][0])
  return <div className="git-author-field">
    <div><strong>{label}</strong><small>{description}</small></div>
    <div className="git-author-controls">
      <Select aria-label={t(`${label}来源`, `${label} source`)} value={value} disabled={disabled} onChange={event => {
        const source = event.target.value
        if (source === 'legacy') change(undefined)
        else if (source === 'inherit') change({ source: 'inherit' })
        else if (source === 'custom') change({ source: 'custom', value: localValue })
        else {
          const option = modes.find(([key]) => key === source)
          if (option) change({ source: option[0] })
        }
      }}>
        {inherit && <option value="inherit">{t('继承全局设置', 'Inherit organization defaults')}</option>}
        {modes.map(([source, title]) => <option key={source} value={source}>{title}</option>)}
        <option value="custom">{t('自定义', 'Custom')}</option>
        {localValue && <option value="legacy">{t('保留本机现有值', 'Keep this device’s existing value')}</option>}
      </Select>
      {rule && 'value' in rule && <Input aria-label={t(`自定义${label}`, `Custom ${label}`)}
        autoComplete="off" type={inputType} value={rule.value} maxLength={limit} disabled={disabled} required
        onChange={event => change({ source: 'custom', value: event.target.value })} />}
      {value === 'legacy' && <small className="git-local-author-value">{localValue}</small>}
    </div>
  </div>
}

export function GitAuthorPolicyEditor({ api, policy, local, spaceId, editable }: {
  api: AssistantApi; policy?: GitAuthorPolicy; local: GitAuthorSettings; spaceId?: string; editable: boolean
}) {
  const { t } = useUiLanguage()
  const { pending, error, run, clearError } = useWorkspaceAction()
  const [draft, setDraft] = useState<{ base: GitAuthorPolicy; policy: GitAuthorPolicy }>()
  const [saved, setSaved] = useState(false)
  const value = draft?.policy ?? policy ?? {}
  const stale = !!draft && JSON.stringify(draft.base) !== JSON.stringify(policy ?? {})
  const isSpace = !!spaceId
  function change<Key extends keyof GitAuthorPolicy>(key: Key, rule: GitAuthorPolicy[Key]) {
    setSaved(false)
    clearError()
    setDraft(previous => ({ base: previous?.base ?? policy ?? {}, policy: { ...(previous?.policy ?? policy), [key]: rule } }))
  }
  return <section className="git-settings-card git-author-settings">
    <div><h2>{isSpace ? t('提交作者设置', 'Commit author settings') : t('全局 Git 设置', 'Organization Git defaults')}</h2>
      <p className="team-muted">{isSpace ? t('设置此空间新建托管仓库的提交作者。独立配置的 Agent 仍使用自己的值。', 'Set the commit author for new managed checkouts in this space. Agent-specific values take priority.') :
        t('组织内新建的托管仓库使用这些默认值。空间和 Agent 可单独设置。', 'New managed checkouts use these organization defaults. Spaces and agents can supply their own values.')}</p></div>
    <form className="git-author-policy-form" onSubmit={event => {
      event.preventDefault()
      if (!draft || pending || !editable || stale) return
      void run(async () => {
        await api.workspaceCommand({ type: 'git.authorPolicy', spaceId, policy: parseGitAuthorPolicy(draft.policy, isSpace), ifPolicy: draft.base })
        setDraft(undefined)
        setSaved(true)
      })
    }}>
      <AuthorField label={t('提交者名称', 'Commit author name')} description={t('Git 提交使用的作者名称。', 'The author name recorded on Git commits.')}
        modes={[[ 'machine', t('使用机器 Git 配置', 'Use machine Git config') ], [ 'actor-agent', t('使用者名 + Agent 名', 'User name + agent name') ]]}
        rule={value.name} localValue={local.name} inherit={isSpace} disabled={!editable || pending} limit={160} change={rule => change('name', rule)} />
      <AuthorField label={t('提交者邮箱', 'Commit author email')} description={t('自定义邮箱在对应组织或空间内可见。', 'A custom email is visible within this organization or space.')}
        modes={[[ 'machine', t('使用机器 Git 配置', 'Use machine Git config') ]]}
        rule={value.email} localValue={local.email} inherit={isSpace} disabled={!editable || pending} limit={254} inputType="email" change={rule => change('email', rule)} />
      <AuthorField label={t('Co-authored-by 签名', 'Co-authored-by signature')}
        description={value.coauthor?.source === 'agent' ? agentCoauthor : t('为托管仓库中的提交添加联署署名。', 'Add a co-author trailer to commits in managed checkouts.')}
        modes={[[ 'off', t('关闭', 'Off') ], [ 'agent', t('开启', 'On') ]]}
        rule={value.coauthor} localValue={local.coauthor} inherit={isSpace} disabled={!editable || pending} limit={300} change={rule => change('coauthor', rule)} />
      {stale && <p className="team-error" role="alert" data-feedback="error">{t('设置已在其他位置更新。重新载入后可以继续编辑。', 'Settings changed elsewhere. Reload before continuing.')}</p>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      {saved && <FeedbackNotice tone="success" message={t('Git 作者设置已保存。', 'Git author settings saved.')} />}
      {editable && <div className="team-actions">
        {draft && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { setDraft(undefined); clearError() }}>
          {stale ? t('重新载入', 'Reload') : t('取消更改', 'Cancel changes')}
        </Button>}
        <Button type="submit" variant="primary" size="sm" disabled={!draft || pending || stale}>{t('保存作者设置', 'Save author settings')}</Button>
      </div>}
    </form>
  </section>
}
