import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useEffect, useState } from 'react'
import type { AdditionalRuntimeId, RuntimeCatalog } from '../../shared/assistant'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { Input } from './ui-kit/Input'
import { localRuntime } from './local-runtimes'

const piGuide = 'https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/providers.md'
const antigravityGuide = 'https://antigravity.google/docs/install?tab=cli'

export function AdditionalRuntimeSettings({ api, snapshot, runtimeId }: { api: AssistantApi; snapshot: Snapshot; runtimeId: AdditionalRuntimeId }) {
  const { status, label } = localRuntime(snapshot, runtimeId)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [catalog, setCatalog] = useState<RuntimeCatalog>()
  const [model, setModel] = useState(snapshot.piDefaultModel ?? '')
  const [path, setPath] = useState(snapshot.antigravityExecutable ?? '')
  const piReady = runtimeId === 'pi' && status?.state === 'ready'
  const working = pending || status?.state === 'checking'
  useEffect(() => { setModel(snapshot.piDefaultModel ?? '') }, [snapshot.piDefaultModel])
  useEffect(() => { setPath(snapshot.antigravityExecutable ?? '') }, [snapshot.antigravityExecutable])
  useEffect(() => {
    if (!piReady) return
    let live = true
    void api.runtimeCatalog({ runtimeId: 'pi' }).then(value => { if (live) setCatalog(value) }, () => {
      if (live) setError('暂时无法读取 Pi 模型列表。')
    })
    return () => { live = false }
  }, [api, piReady, snapshot.piDefaultModel])

  async function run(action: () => Promise<void>, result?: string) {
    setPending(true); setError(''); setNotice('')
    try { await action(); setNotice(result ?? '') }
    catch (reason) { setError(formatError(reason)) }
    finally { setPending(false) }
  }

  return <section data-runtime={runtimeId} className="machine-codex-settings">
    <div className="codex-settings-card">
      <div className="codex-settings-row"><div><strong>{label}{status?.version && ` · 版本 ${status.version}`}</strong><p className="machine-note">{status?.detail}</p></div>
        <Button type="button" variant="outline" disabled={working} onClick={() => void run(() => api.checkAdditionalRuntime(runtimeId))}>重新检测</Button>
      </div>
      {runtimeId === 'pi' ? <div className="codex-settings-row">
        <div><strong>默认模型</strong><p className="machine-note">新对话使用此模型，Agent 和对话可另选。</p></div>
        <div className="codex-model"><Combobox label="Pi 默认模型" value={model} onValueChange={setModel} groups={[{ options: [
          { value: '', label: '自动选择' },
          ...(model && !catalog?.models.some(item => item.id === model) ? [{ value: model, label: model }] : []),
          ...(catalog?.models ?? []).map(item => ({ value: item.id, label: item.label })),
        ] }]} disabled={working || !piReady} />
          <Button type="button" variant="outline" disabled={working || model === (snapshot.piDefaultModel ?? '')} onClick={() => void run(() => api.setPiDefaultModel(model || null), '已保存默认模型。')}>保存模型</Button>
        </div>
      </div> : <div className="codex-settings-section">
        <strong>Antigravity CLI 程序路径</strong>
        <p className="machine-note codex-path">{status?.executable ?? '自动检测'}</p>
        <div className="codex-setting-inputs"><Input aria-label="Antigravity CLI 路径" placeholder="自动检测" value={path} onChange={event => setPath(event.target.value)} disabled={working} />
          <Button type="button" variant="outline" disabled={working} onClick={() => void run(async () => { const chosen = await api.chooseMachineRuntimeExecutable?.(); if (chosen) setPath(chosen) })}>选择程序</Button>
          <Button type="button" variant="outline" disabled={working || path.trim() === (snapshot.antigravityExecutable ?? '')} onClick={() => void run(() => api.setAntigravityExecutable(path.trim() || null), '已保存程序路径。')}>保存路径</Button>
        </div>
        {snapshot.antigravityExecutable && <Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => void run(() => api.setAntigravityExecutable(null), '已恢复自动检测。')}>恢复自动检测</Button>}
      </div>}
      {piReady && catalog?.modelError && <p className="machine-note">{catalog.modelError}</p>}
    </div>
    <Button type="button" variant="ghost" mode="link" onClick={() => void run(() => api.openLink(runtimeId === 'pi' ? piGuide : antigravityGuide))}>{runtimeId === 'pi' ? '配置 Pi 模型凭据' : '打开官方安装指南'}</Button>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}
  </section>
}
