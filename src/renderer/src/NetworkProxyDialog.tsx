import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi } from '../../shared/application-api'
import { useContext, useEffect, useId, useState } from 'react'
import type { FormEvent } from 'react'
import type { NetworkProxySettings } from '../../shared/network-proxy'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { formatError } from './workspace-ui'
import { MachineSettingsDataContext } from './machine-settings-data'
import './network-proxy.css'

const choices = [
  { value: 'system', title: '使用系统代理', description: '沿用操作系统的网络代理配置。' },
  { value: 'direct', title: '直接连接', description: '通过当前网络直接访问。' },
  { value: 'manual', title: '手动配置代理', description: '使用指定的 HTTP、HTTPS 或 SOCKS5 代理。' },
] as const

export function NetworkProxyDialog({ api, close }: { api: AssistantApi; close: () => void }) {
  const machineSettings = useContext(MachineSettingsDataContext)
  const [mode, setMode] = useState<NetworkProxySettings['mode']>()
  const [proxyUrl, setProxyUrl] = useState('')
  const [pending, setPending] = useState<'test' | 'save'>()
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; message: string; route?: string }>()
  const [revision, setRevision] = useState(0)
  const descriptionId = useId()

  useEffect(() => {
    let active = true
    void api.networkProxySettings().then(settings => {
      if (active) { setMode(settings.mode); setProxyUrl(settings.proxyUrl ?? '') }
    }, error => { if (active) setNotice({ kind: 'error', message: formatError(error) }) })
    return () => { active = false }
  }, [api, revision])

  async function apply(action: 'test' | 'save') {
    if (!mode || pending) return
    setPending(action)
    setNotice(undefined)
    const input: NetworkProxySettings = mode === 'manual' ? { mode, proxyUrl: proxyUrl.trim() } : { mode }
    try {
      if (action === 'save') {
        const desktop = await api.setNetworkProxySettings(input)
        const proxy = machineSettings?.data?.proxy
        if (proxy) machineSettings?.update({ proxy: { ...proxy, desktop } })
        close()
      } else {
        const result = await api.testNetworkProxySettings(input)
        setNotice({ kind: result.ok ? 'success' : 'error', message: result.message, route: result.route })
      }
    } catch (error) { setNotice({ kind: 'error', message: formatError(error) }) }
    finally { setPending(undefined) }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void apply('save')
  }

  return <Modal title="网络代理" className="network-proxy-dialog" onClose={() => { if (!pending) close() }}>
    <form className="network-proxy-form" onSubmit={submit}>
      <div className="network-proxy-body">
        <p className="team-muted">设置此设备上 CrewMesh 的 HTTP 连接。本机服务始终直连。</p>
        <RadioGroup aria-label="连接方式" value={mode ?? ''} disabled={!mode || !!pending} onValueChange={value => {
          const choice = choices.find(item => item.value === value)
          if (choice) { setMode(choice.value); setNotice(undefined) }
        }}>
          {choices.map(choice => <label className="network-proxy-choice" key={choice.value}>
            <RadioGroupItem value={choice.value} aria-label={choice.title} />
            <span><strong>{choice.title}</strong><small>{choice.description}</small></span>
          </label>)}
        </RadioGroup>
        <label className="network-proxy-address" data-layout-hidden={mode !== 'manual' || undefined} inert={mode !== 'manual'}>代理地址
          <Input aria-describedby={descriptionId} type="url" spellCheck={false} autoComplete="off" placeholder="http://proxy.example:8080" maxLength={512} required={mode === 'manual'}
            disabled={mode !== 'manual' || !!pending} value={proxyUrl} onChange={event => { setProxyUrl(event.target.value); setNotice(undefined) }} />
          <small id={descriptionId}>输入协议、主机和端口。连接凭据由代理环境管理。</small>
        </label>
        <p className="team-muted">测试连接会访问 GitHub 公共 API。Codex、独立连接器进程、团队服务和外部浏览器使用各自的网络配置。</p>
        <div className="network-proxy-feedback">
          <div className={`network-proxy-notice ${notice?.kind === 'error' ? 'team-error' : ''}`} role={notice?.kind === 'error' ? 'alert' : 'status'} data-layout-hidden={!!mode && !notice || undefined} data-feedback={notice?.kind === 'error' ? 'error' : 'info'}>
            <p>{notice?.message ?? (!mode ? <LoadingSkeleton variant="inline" label="正在读取设置…" /> : '')}</p>{notice?.route && <small>测试路由 · {notice.route}</small>}
          </div>
          <Button type="button" className="secondary-button" data-layout-hidden={!!mode || !notice || undefined} disabled={!!mode || !notice}
            onClick={() => { setNotice(undefined); setRevision(value => value + 1) }}>重新读取设置</Button>
        </div>
      </div>
      <div className="team-actions network-proxy-footer">
        <Button type="button" variant="outline" disabled={!mode || !!pending || (mode === 'manual' && !proxyUrl.trim())}
          onClick={() => void apply('test')}>{pending === 'test' ? '正在测试…' : '测试连接'}</Button>
        <Button type="button" variant="ghost" disabled={!!pending} onClick={close}>取消</Button>
        <Button type="submit" variant="primary" disabled={!mode || !!pending || (mode === 'manual' && !proxyUrl.trim())}>{pending === 'save' ? '正在应用…' : '保存并应用'}</Button>
      </div>
    </form>
  </Modal>
}
