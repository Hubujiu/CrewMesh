import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { teamServiceOrigin } from '../../shared/workspace-access'
import { useMemo, useState } from 'react'
import { useUiLanguage } from './ui-language'
import { organizationColors, organizationIcons, organizationSlug } from '../../shared/organization-brand'
import type { OrganizationColor, OrganizationIcon } from '../../shared/organization-brand'
import { formatOrganizationDeepLink } from '../../shared/task-deep-link'
import { OrganizationMark } from './OrganizationMark'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { useWorkspaceAction } from './workspace-ui'
import './OrganizationBrandSettings.css'

const iconNames: Record<OrganizationIcon,string> = { building:'建筑', layers:'图层', sparkles:'星光', globe:'地球', rocket:'火箭', briefcase:'公文包', leaf:'叶子', code:'代码' }
const colorNames: Record<OrganizationColor,string> = { blue:'蓝色', purple:'紫色', teal:'青色', green:'绿色', orange:'橙色', rose:'玫红', slate:'灰色' }
export function OrganizationBrandSettings({ api, snapshot, organization, disabled }: { api: AssistantApi; snapshot: Snapshot; organization: Snapshot['workspace']['organizations'][number]; disabled: boolean }) {
  const { t } = useUiLanguage()
  const [icon, setIcon] = useState<OrganizationIcon>(organization.brand?.icon ?? 'building')
  const [color, setColor] = useState<OrganizationColor>(organization.brand?.color ?? 'blue')
  const [slug, setSlug] = useState(organization.brand?.slug ?? '')
  const [revision, setRevision] = useState(organization.brand?.revision ?? 0)
  const [copied, setCopied] = useState(false)
  const [notice, setNotice] = useState('')
  const action = useWorkspaceAction()
  const stale = (organization.brand?.revision ?? 0) !== revision
  const invalid = !!slug && !organizationSlug(slug)
  const changed = icon !== (organization.brand?.icon ?? 'building') || color !== (organization.brand?.color ?? 'blue') || slug !== (organization.brand?.slug ?? '')
  const persistedLink = useMemo(() => {
    const server = snapshot.account.server ? teamServiceOrigin(snapshot.account.server) : undefined
    if (snapshot.account.server && !server) return undefined
    try { return formatOrganizationDeepLink({ kind:'organization', organizationId:organization.id, ...(organization.brand?.slug ? { slug:organization.brand.slug } : {}), ...(server ? { server } : {}) }) }
    catch { return undefined }
  }, [organization.id, organization.brand?.slug, snapshot.account.server])
  const canSave = !disabled && !action.pending && !stale && !invalid && changed
  function saveBrand() {
    if (!canSave) return
    void action.run(async () => {
      await api.workspaceCommand({type:'organization.updateBrand',id:organization.id,icon,color,slug:slug || null,ifRevision:revision})
      setRevision(revision + 1); setNotice(t('组织图标和地址已保存。', 'Organization icon and address saved.'))
    })
  }
  function reload() { setIcon(organization.brand?.icon ?? 'building'); setColor(organization.brand?.color ?? 'blue'); setSlug(organization.brand?.slug ?? ''); setRevision(organization.brand?.revision ?? 0); setNotice('') }
  return <div className="organization-brand-settings">
    <div className="organization-settings-row"><span><strong>{t('组织图标', 'Organization icon')}</strong><small>{t('显示在组织切换器中。', 'Shown in the organization switcher.')}</small></span><Popover><PopoverTrigger asChild><Button type="button" variant="outline" aria-label={t('选择组织图标', 'Choose organization icon')} disabled={disabled || action.pending}><OrganizationMark brand={{icon,color}} />{t('选择图标', 'Choose icon')}</Button></PopoverTrigger>
      <PopoverContent align="start" className="organization-brand-picker" aria-label={t('组织图标选择', 'Organization icon selection')}><strong>{t('图标', 'Icon')}</strong><div>{organizationIcons.map(value => <Button type="button" key={value} variant="ghost" mode="icon" aria-label={t(iconNames[value], value)} aria-pressed={icon===value} onClick={() => { setIcon(value); setNotice('') }}><OrganizationMark brand={{icon:value,color}} /></Button>)}</div><strong>{t('颜色', 'Color')}</strong><div>{organizationColors.map(value => <Button type="button" key={value} variant="ghost" mode="icon" aria-label={t(colorNames[value], value)} aria-pressed={color===value} onClick={() => { setColor(value); setNotice('') }}><OrganizationMark brand={{icon,color:value}} /></Button>)}</div></PopoverContent></Popover>
    </div>
    <label className="organization-settings-row"><span><strong>{t('组织地址', 'Organization address')}</strong><small>{t('可选短名称，3–40 位小写字母、数字及单个连字符。', 'Optional short name, 3–40 lowercase letters, digits and single hyphens.')}</small></span><Input aria-label={t('组织地址', 'Organization address')} value={slug} maxLength={40} disabled={disabled || action.pending} onChange={event => { setSlug(event.target.value); setNotice(''); setCopied(false) }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); saveBrand() } }} placeholder={t('例如 crewmesh-team', 'For example, crewmesh-team')} /></label>
    <div className="organization-brand-footer">
      <div className="organization-brand-meta">
        <p className="organization-brand-link" aria-label={t('已保存的组织链接', 'Saved organization link')}>{t('当前链接：', 'Current link: ')}{persistedLink ? <code>{persistedLink}</code> : t('当前服务地址不支持组织链接。', 'The current service address does not support organization links.')}</p>
        {(invalid || stale || action.error || notice) && <span className="organization-brand-status">{invalid && <span role="alert" className="team-error" data-feedback="error">{t('请输入有效且非保留的组织短名称。', 'Enter a valid, non-reserved organization short name.')}</span>}{stale && <span role="alert" className="team-error" data-feedback="error">{t('组织设置已更新，请重新载入后修改。', 'Organization settings changed. Reload before editing.')}</span>}{action.error && <span role="alert" className="team-error" data-feedback="error">{action.error}</span>}{notice && <FeedbackNotice message={notice} />}</span>}
      </div>
      <div className="organization-brand-actions">
        {stale && <Button type="button" variant="outline" size="sm" onClick={reload}>{t('重新载入', 'Reload')}</Button>}
        <Button type="button" variant="outline" size="sm" disabled={action.pending || !persistedLink} onClick={() => void action.run(async () => { if (!persistedLink) return; await api.copyText(persistedLink); setCopied(true) })}>{copied ? t('已复制', 'Copied') : t('复制组织链接', 'Copy organization link')}</Button>
        <Button type="button" variant="outline" size="sm" disabled={!canSave} onClick={saveBrand}>{t('保存图标和地址', 'Save icon and address')}</Button>
      </div>
    </div>
  </div>
}
