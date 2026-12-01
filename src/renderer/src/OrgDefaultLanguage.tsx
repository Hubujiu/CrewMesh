import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import type { Organization, OrganizationDefaultLanguage } from '../../shared/workspace-access'
import { useState } from 'react'
import { Select } from './ui-kit/Select'
import { useWorkspaceAction } from './workspace-ui'
import { useUiLanguage } from './ui-language'

export function OrgDefaultLanguage({ api, organization }: { api: AssistantApi; organization: Organization }) {
  const { t } = useUiLanguage()
  const { pending, error, run } = useWorkspaceAction()
  const [notice, setNotice] = useState('')
  const manager = organization.role === 'owner' || organization.role === 'admin'
  return <section aria-labelledby="organization-language-heading"><h2 id="organization-language-heading">{t('组织默认语言', 'Organization default language')}</h2>
    <div className="team-card organization-settings-card"><label className="organization-settings-row"><span><strong>{t('默认语言', 'Default language')}</strong><small>{t('用于新生成的默认任务类型、任务状态和邀请邮件，与个人界面语言分别设置。', 'Used for newly generated default task types, statuses, and invitation emails. This is separate from your interface language.')}</small></span>
      <Select aria-label={t('组织默认语言', 'Organization default language')} value={organization.defaultLanguage ?? 'zh-CN'} disabled={!manager || pending} onChange={event => {
        const language = event.target.value as OrganizationDefaultLanguage
        setNotice('')
        void run(async () => { await api.workspaceCommand({ type: 'organization.defaultLanguage', id: organization.id, language }); setNotice(t('组织默认语言已保存。', 'Organization default language saved.')) })
      }}><option value="zh-CN">简体中文</option><option value="en">English</option></Select></label></div>
    {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}
  </section>
}
