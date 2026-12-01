import { FeedbackNotice } from './Feedback'
import type { AssistantApi, UpdateCheckResult } from '../../shared/application-api'
import { useState } from 'react'
import { CrewMeshLogo } from './BrandLogo'
import { UpdateAction } from './DesktopUpdateNotice'
import { Button } from './ui-kit/Button'
import { useUiLanguage } from './ui-language'
import './about-page.css'

export function AboutPage({ api, version }: { api: AssistantApi; version?: string }) {
  const { t } = useUiLanguage()
  const [result, setResult] = useState<UpdateCheckResult | null>(null)
  const [checking, setChecking] = useState(false)
  async function check() {
    setChecking(true)
    try { setResult(await api.checkForUpdates()) }
    catch { setResult({ status: 'error', message: t('无法检查更新。请稍后重试。', 'Could not check for updates. Try again later.') }) }
    finally { setChecking(false) }
  }
  const status = checking ? t('正在检查更新…', 'Checking for updates…') : !result ? t('尚未检查更新', 'Updates not checked') : result.status === 'unconfigured' ? t('尚未配置更新源', 'Update source not configured') : result.status === 'current' ? t('CrewMesh 已是最新版本', 'CrewMesh is up to date') : result.status === 'available' ? t(`发现新版本 ${result.version}`, `New version available: ${result.version}`) : result.message
  return <div className="team-card team-row about-card">
    <span className="about-brand-icon" aria-hidden="true"><CrewMeshLogo size={42} /></span>
    <div className="about-brand-copy">
      <div className="about-brand-title">
        <strong>CrewMesh</strong>
        {version && <span className="about-version-pill">v{version}</span>}
      </div>
      <small>{t('AI Agent 与团队协作本地桌面工作台', 'A local desktop workspace for AI agents and team collaboration')}</small>
    </div>
    <div className="about-actions"><FeedbackNotice message={status} />
      {!checking && result?.status === 'available' && <UpdateAction key={result.version} api={api} update={result} />}
      {!checking && result?.status === 'available' && <Button type="button" variant="outline" onClick={() => void api.openLink(result.releaseUrl).catch(() => setResult({ status: 'error', message: t('无法打开发布页面。', 'Could not open the release page.') }))}>{t('查看发布页面', 'View release')}</Button>}
      <Button type="button" variant="outline" disabled={checking} onClick={() => void check()}>{t('检查更新', 'Check for updates')}</Button>
    </div>
  </div>
}
