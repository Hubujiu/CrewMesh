import { useEffect, useState } from 'react'
import type { AssistantApi, UpdateCheckResult } from '../../shared/application-api'
import { Button } from './ui-kit/Button'
import { useUiLanguage } from './ui-language'
import './desktop-update.css'

type AvailableUpdate = Extract<UpdateCheckResult, { status: 'available' }>

export function UpdateAction({ api, update, onPending }: {
  api: AssistantApi
  update: AvailableUpdate
  onPending?: (pending: boolean) => void
}) {
  const { t } = useUiLanguage()
  const [state, setState] = useState<'idle' | 'pending' | 'restarting' | 'error'>('idle')
  const install = api.installUpdate
  if (!update.canInstall || !install) return null
  const busy = state === 'pending' || state === 'restarting'
  async function apply() {
    if (busy || !install) return
    setState('pending')
    onPending?.(true)
    try { await install(update.version); setState('restarting') }
    catch { setState('error'); onPending?.(false) }
  }
  return <div className="desktop-update-action">
    <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => void apply()}>
      {state === 'pending' ? t('正在下载并安装…', 'Downloading and installing…')
        : state === 'restarting' ? t('正在重启…', 'Restarting…')
          : state === 'error' ? t('重试更新', 'Retry update') : t('更新并重启', 'Update and restart')}
    </Button>
    {state === 'error' && <small role="alert" data-feedback="error">{t('更新失败，请检查网络和可用磁盘空间后重试。', 'Update failed. Check your connection and disk space, then retry.')}</small>}
  </div>
}

export function DesktopUpdateNotice({ api }: { api: AssistantApi }) {
  const { t } = useUiLanguage()
  const [update, setUpdate] = useState<AvailableUpdate>()
  const [dismissed, setDismissed] = useState<string>()
  const [pending, setPending] = useState(false)
  const [linkError, setLinkError] = useState(false)
  useEffect(() => {
    let active = true
    const check = () => {
      void api.checkForUpdates().then(result => {
        if (!active) return
        if (result.status === 'available') setUpdate(result)
        if (result.status === 'current') setUpdate(undefined)
      }).catch(() => undefined)
    }
    const startup = window.setTimeout(check, 5_000)
    const periodic = window.setInterval(check, 4 * 60 * 60_000)
    return () => { active = false; window.clearTimeout(startup); window.clearInterval(periodic) }
  }, [api])
  if (!update || dismissed === update.version) return null
  return <aside className="desktop-update-notice" aria-label={t('CrewMesh 更新', 'CrewMesh update')}>
    <div role="status">
      <strong>{t(`CrewMesh ${update.version} 可更新`, `CrewMesh ${update.version} is available`)}</strong>
      <p>{t('桌面端和 CLI 将一起更新。', 'The desktop app and CLI update together.')}</p>
    </div>
    <div className="desktop-update-actions">
      {update.canInstall
        ? <UpdateAction api={api} update={update} onPending={setPending} />
        : <Button type="button" size="sm" variant="outline" onClick={() => void api.openLink(update.releaseUrl).catch(() => setLinkError(true))}>
          {t('查看发布页面', 'View release')}
        </Button>}
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setDismissed(update.version)}>{t('稍后', 'Later')}</Button>
    </div>
    {linkError && <small role="alert" data-feedback="error">{t('无法打开发布页面。', 'Could not open the release page.')}</small>}
  </aside>
}
