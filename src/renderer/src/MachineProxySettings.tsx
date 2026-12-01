import type { AssistantApi } from '../../shared/application-api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { validateMachineProxy } from '../../shared/network-proxy'
import type { MachineProxySettings, MachineProxySnapshot } from '../../shared/network-proxy'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { useMachineSettings } from './machine-settings-data'

const labels = { desktop: '跟随本机桌面端代理', system: '使用系统代理', direct: '不使用代理', manual: '自定义' } as const

export function MachineProxySettingsSection({ api }: { api: AssistantApi }) {
  const { data, update } = useMachineSettings()
  const snapshot = data?.proxy
  const [mode, setMode] = useState(snapshot?.settings.mode)
  const [address, setAddress] = useState(snapshot?.settings.proxyUrl ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const generation = useRef(0)
  const mounted = useRef(true)
  const accept = useCallback((value: MachineProxySnapshot) => { update({ proxy: value }); setMode(value.settings.mode); setAddress(value.settings.proxyUrl ?? '') }, [update])
  const refresh = useCallback(async () => {
    if (!api.machineProxySettings) return
    const request = ++generation.current
    setBusy(true); setError(''); setSaved(false)
    try { const value = await api.machineProxySettings(); if (mounted.current && request === generation.current) accept(value) }
    catch { if (mounted.current && request === generation.current) setError('无法读取网络代理设置，请重试。') }
    finally { if (mounted.current && request === generation.current) setBusy(false) }
  }, [api, accept])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++ } }, [])
  async function save(nextMode: MachineProxySettings['mode'], nextAddress: string) {
    if (!api.setMachineProxySettings || !snapshot) return
    if (nextMode === snapshot.settings.mode && (nextMode !== 'manual' || nextAddress.trim() === (snapshot.settings.proxyUrl ?? ''))) return
    if (nextMode === 'manual' && !nextAddress.trim()) return
    let choice: MachineProxySettings
    try { choice = validateMachineProxy(nextMode === 'manual' ? { mode: nextMode, proxyUrl: nextAddress.trim() } : { mode: nextMode }) }
    catch (error) { setError(error instanceof Error ? error.message : '代理地址无效。'); return }
    const request = ++generation.current
    setBusy(true); setError(''); setSaved(false)
    try {
      const value = await api.setMachineProxySettings(choice)
      if (mounted.current && request === generation.current) { accept(value); setSaved(true) }
      else if (!mounted.current) update({ proxy: value })
    } catch { if (mounted.current && request === generation.current) setError('无法保存网络代理设置，请重试。') }
    finally { if (mounted.current && request === generation.current) setBusy(false) }
  }
  if (!api.machineProxySettings || !api.setMachineProxySettings) return null
  const desktop = snapshot?.desktop
  return <section className="machine-proxy" aria-labelledby="machine-proxy-title">
    <div className="machine-section-heading"><h3 id="machine-proxy-title">网络代理</h3><Button type="button" className="secondary-button" disabled={busy} onClick={() => void refresh()}>刷新</Button></div>
    <form className="machine-proxy-card" onSubmit={event => { event.preventDefault(); if (mode) void save(mode, address) }}>
      <div className="machine-proxy-row"><label htmlFor="machine-proxy-mode">代理模式</label><Select id="machine-proxy-mode" aria-label="代理模式" value={mode ?? ''} disabled={busy || !mode} onChange={event => {
        const next = event.target.value as MachineProxySettings['mode']
        setMode(next); setError(''); setSaved(false)
        void save(next, address)
      }}>
        <option value="" disabled>无法读取，请刷新</option>
        {Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </Select></div>
      {mode === 'desktop' && desktop && <p className="machine-note">当前跟随本机桌面端代理：{labels[desktop.mode]}</p>}
      {mode === 'manual' && <label className="machine-proxy-address">代理地址<Input value={address} disabled={busy} onChange={event => { setAddress(event.target.value); setError(''); setSaved(false) }}
        onBlur={() => void save('manual', address)} placeholder="http://proxy.example:8080" spellCheck={false} autoComplete="off" maxLength={512} aria-describedby="machine-proxy-help" />
        <small id="machine-proxy-help">输入 HTTP、HTTPS 或 SOCKS5 协议、主机和端口，不支持连接凭据。按回车或移开焦点后自动保存。</small></label>}
      {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{saved && <p role="status" className="machine-note">已自动保存。</p>}
    </form>
  </section>
}
