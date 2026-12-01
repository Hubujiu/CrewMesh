import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import type { RuntimeCatalog } from '../../shared/assistant'
import { validateCodexEnvironment, validateCodexParameters } from '../../shared/codex-launch'
import { copilotInstallGuide, copilotNpmInstall, copilotWingetInstall, validateCopilotParameters } from '../../shared/copilot-launch'
import { activeMachineRuntime } from '../../shared/machine-runtime-profiles'
import { Button } from './ui-kit/Button'
import { RuntimeParameterEditor } from './PasteCodexParameters'
import { Input } from './ui-kit/Input'
import { Combobox } from './ui-kit/Combobox'
import { Modal } from './Modal'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { ChevronDown } from './ui-kit/icons'
import './codex-machine-settings.css'

type Parameter = { key: string; value: string }
type Environment = { name: string; value?: string; savedName?: string }
const codexInstallCommand = 'npm install -g @openai/codex'
const codexCliGuide = 'https://developers.openai.com/codex/cli'

export function CopilotMachineSettingsDialog({ api, snapshot, close }: { api: AssistantApi; snapshot: Snapshot; close: () => void }) {
  return <Modal title="此电脑 · GitHub Copilot" className="copilot-runtime-dialog" onClose={close}>
    <CodexMachineSettings api={api} snapshot={snapshot} copilot />
  </Modal>
}

export function CodexMachineSettings({ api, snapshot, copilot = false }: { api: AssistantApi; snapshot: Snapshot; copilot?: boolean }) {
  const settings = copilot ? snapshot.copilotRuntimeSettings : snapshot.codexRuntimeSettings
  const status = (copilot ? snapshot.copilot : snapshot.codex) ?? { state: 'unknown' as const }
  const label = copilot ? 'GitHub Copilot' : 'Codex'
  const command = copilot ? 'copilot' : 'codex'
  const checkRuntime = copilot ? api.checkCopilot : api.checkCodex
  const testRuntime = copilot ? api.testCopilotRuntime : api.testCodexRuntime
  const saveSettings = copilot ? api.setCopilotRuntimeSettings : api.setCodexRuntimeSettings
  const activeRuntime = copilot ? undefined : activeMachineRuntime(snapshot.machineRuntimeProfiles)
  const [executable, setExecutable] = useState(settings?.executable ?? '')
  const [model, setModel] = useState(settings?.modelId ?? '')
  const [parameters, setParameters] = useState<Parameter[]>(settings?.parameters ?? [])
  const [environment, setEnvironment] = useState<Environment[]>((settings?.environment ?? []).map(name => ({ name, savedName: name })))
  const [catalog, setCatalog] = useState<RuntimeCatalog>()
  const catalogRequest = useRef(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [pathOpen, setPathOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [nodeInstalled, setNodeInstalled] = useState(true)
  const parameterSnapshot = JSON.stringify(settings?.parameters ?? [])
  const environmentSnapshot = JSON.stringify(settings?.environment ?? [])
  useEffect(() => { setExecutable(settings?.executable ?? ''); setModel(settings?.modelId ?? '') }, [settings?.executable, settings?.modelId])
  useEffect(() => { setParameters(JSON.parse(parameterSnapshot)); setEnvironment((JSON.parse(environmentSnapshot) as string[]).map(name => ({ name, savedName: name }))) }, [parameterSnapshot, environmentSnapshot])
  useEffect(() => {
    const request = ++catalogRequest.current
    setCatalog(undefined)
    if (status.executable) void api.runtimeCatalog(copilot ? { runtimeId: 'copilot' } : undefined).then(result => { if (request === catalogRequest.current) setCatalog(result) }).catch(() => { if (request === catalogRequest.current) setError(`无法读取当前 ${label} 的模型列表。`) })
    return () => { catalogRequest.current++ }
  }, [api, copilot, label, status.executable, settings?.executable])
  async function refreshCatalog() {
    const request = ++catalogRequest.current
    setCatalog(undefined)
    try { const result = await api.runtimeCatalog(copilot ? { runtimeId: 'copilot' } : undefined); if (request === catalogRequest.current) setCatalog(result) }
    catch { if (request === catalogRequest.current && status.executable) setError(`无法读取当前 ${label} 的模型列表。`) }
  }
  if (!saveSettings) return null
  async function save(input: Parameters<NonNullable<AssistantApi['setCodexRuntimeSettings']>>[0]) {
    setBusy(true); setError(''); setNotice('')
    try { await saveSettings!(input); setNotice('设置已保存。'); return true } catch (e) { setError(e instanceof Error ? e.message : `无法保存 ${label} 设置。`); return false } finally { setBusy(false) }
  }
  async function saveLaunch() {
    try {
      const validatedParameters = (copilot ? validateCopilotParameters : validateCodexParameters)(parameters)
      const validatedEnvironment = validateCodexEnvironment(environment.map(row => ({ name: row.name.trim(), ...(row.value !== undefined ? { value: row.value } : {}) })))
      for (let index = 0; index < environment.length; index++) {
        const row = environment[index]
        if (!row.value && (row.value !== undefined || validatedEnvironment[index].name !== row.savedName?.toUpperCase())) {
          throw new Error('新变量或重命名的变量需要填写值。')
        }
      }
      if (await save({ parameters: validatedParameters, environment: validatedEnvironment })) {
        setEnvironment(validatedEnvironment.map(row => ({ name: row.name, savedName: row.name })))
        await refreshCatalog()
      }
    } catch (e) { setError(e instanceof Error ? e.message : '启动配置无效。') }
  }

  async function run(action: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await action() } catch (e) { setError(e instanceof Error ? e.message : '操作失败。') } finally { setBusy(false) } }
  return <section className="machine-codex-settings" data-runtime={command}>
    <div className="codex-settings-actions">
      {checkRuntime && <Button className="secondary-button" disabled={busy || status.state === 'checking'} onClick={() => void run(async () => { await checkRuntime(); await refreshCatalog(); setNotice(`已重新检测 ${label}。`) })}>重新检测</Button>}
      {!copilot && <Button className="secondary-button" disabled={busy} onClick={() => { setExecutable(settings?.executable ?? ''); setError(''); setPathOpen(true) }}>配置 Codex CLI 路径</Button>}
      <Button type="button" variant="outline" disabled={busy} aria-expanded={copilot ? guideOpen : undefined} onClick={() => { setError(''); setNotice(''); setGuideOpen(copilot ? !guideOpen : true) }}>安装指引</Button>
    </div>
    {copilot && guideOpen && <section className="copilot-install" aria-label="手动安装指南">
      <h4>手动安装指南</h4><p className="machine-note">在这台机器安装 GitHub Copilot CLI，登录后回到这里重新检测。</p>
      <strong>使用 npm 安装</strong>
      <div className="copilot-install-tabs" role="group" aria-label="Node.js 安装状态">
        <Button type="button" variant="ghost" aria-pressed={nodeInstalled} onClick={() => setNodeInstalled(true)}>我已有 Node.js</Button>
        <Button type="button" variant="ghost" aria-pressed={!nodeInstalled} onClick={() => setNodeInstalled(false)}>先安装 Node.js</Button>
      </div>
      {!nodeInstalled && <p className="machine-note">安装 Node.js 后，重开终端再执行 npm 命令。 <Button type="button" variant="outline" size="sm" onClick={() => void run(() => api.openLink('https://nodejs.org/en/download'))}>下载 Node.js</Button></p>}
      <div className="machine-copy"><code>{copilotNpmInstall}</code><Button type="button" size="sm" variant="outline" onClick={() => void run(async () => { await api.copyText(copilotNpmInstall); setNotice('已复制 npm 安装命令。') })}>复制 npm 命令</Button></div>
      <Collapsible className="copilot-install-options"><CollapsibleTrigger className="copilot-install-toggle">其他方式 <ChevronDown size={14} aria-hidden="true" /></CollapsibleTrigger>
        <CollapsibleContent className="copilot-install-options-content"><strong>WinGet</strong><div className="machine-copy"><code>{copilotWingetInstall}</code><Button type="button" size="sm" variant="outline" onClick={() => void run(async () => { await api.copyText(copilotWingetInstall); setNotice('已复制 WinGet 安装命令。') })}>复制 WinGet 命令</Button></div></CollapsibleContent>
      </Collapsible>
      <Button type="button" variant="ghost" mode="link" onClick={() => void run(() => api.openLink(copilotInstallGuide))}>打开官方指南</Button>
      {notice && <FeedbackNotice message={notice} />}{error && !pathOpen && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    </section>}
    <div className="codex-settings-card">
      <div className="codex-settings-row"><div><strong>{activeRuntime ? `当前 Runtime · ${activeRuntime.name}` : '信息'}</strong><p className="machine-note" data-feedback={status.state === 'ready' ? 'success' : status.state === 'unavailable' ? 'error' : 'info'}>{({ checking: '正在检测', ready: '可用', 'signed-out': '未登录', unavailable: '不可用', unknown: '状态未知' } as const)[status.state]}{status.version ? ` · 版本 ${status.version}` : ''}{status.detail ? ` · ${status.detail}` : ''}</p></div>{testRuntime && <Button className="secondary-button" disabled={busy || !status.executable} onClick={() => void run(async () => { const result = await testRuntime(); if (!result.ok) throw new Error(result.message); setNotice(result.message) })}>测试连接</Button>}</div>
      <div className="codex-settings-row"><div><strong>{activeRuntime ? '内置 Codex CLI 程序路径' : `${label} CLI 程序路径`}</strong><p className="machine-note codex-path">{(activeRuntime ? settings?.executable : status.executable) || settings?.executable || '自动检测'}</p></div><Button className="secondary-button" aria-label={copilot ? '配置 GitHub Copilot CLI 路径' : undefined} disabled={busy} onClick={() => { setExecutable(settings?.executable ?? ''); setError(''); setPathOpen(true) }}>配置</Button></div>
      <div className="codex-settings-row"><div><strong>默认模型</strong><p className="machine-note">{copilot ? '用于未指定模型的新会话。Agent 选择和 COPILOT_MODEL 环境变量优先。' : '应用于未指定模型的新对话。'}</p></div><div className="codex-model"><Combobox label="默认模型" value={model} onValueChange={setModel} placeholder="自动选择" groups={[{ options: [{ value: '', label: '自动选择' }, ...(model && !catalog?.models.some(item => item.id === model) ? [{ value: model, label: model }] : []), ...(catalog?.models ?? []).map(item => ({ value: item.id, label: item.label }))] }]} /><Button className="secondary-button" disabled={busy || !status.executable} onClick={() => void save({ modelId: model || null })}>保存模型</Button></div></div>
      {catalog?.modelError && <p className="machine-note">{catalog.modelError}</p>}
      <div className="codex-settings-section"><strong>{copilot ? '程序附加参数' : '启动配置'}</strong><p className="machine-note">{copilot ? '为 Copilot CLI 添加启动参数。同名 Agent 参数优先。' : '为 Codex 设置支持的配置项，应用于此 Runtime 启动的会话。'}</p>
        <RuntimeParameterEditor parameters={parameters} change={setParameters} disabled={busy} copilot={copilot} />
      </div>
      <div className="codex-settings-section"><strong>环境变量</strong><p className="machine-note">注入 {label} 进程。同名 Agent 设置优先，留空保留已保存的值。</p>
        {environment.map((row, index) => <div className="codex-setting-inputs" key={index}><Input aria-label={`环境变量名 ${index + 1}`} placeholder="变量名" value={row.name} onChange={e => setEnvironment(environment.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} /><Input aria-label={`环境变量值 ${index + 1}`} type="password" autoComplete="off" placeholder={row.savedName ? '已保存，输入以替换' : '变量值'} value={row.value ?? ''} onChange={e => setEnvironment(environment.map((item, i) => i === index ? { ...item, value: e.target.value || (item.savedName ? undefined : '') } : item))} /><Button className="secondary-button" aria-label={`删除环境变量 ${index + 1}`} onClick={() => setEnvironment(environment.filter((_, i) => i !== index))}>删除</Button></div>)}
        <Button type="button" className="secondary-button" disabled={busy || environment.length >= 32} onClick={() => setEnvironment([...environment, { name: '', value: '' }])}>＋ 添加变量</Button>
      </div>
      <div className="codex-settings-save"><Button className="team-primary" disabled={busy} onClick={() => void saveLaunch()}>保存启动配置</Button></div>
    </div>
    {error && !pathOpen && !guideOpen && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{notice && !pathOpen && !guideOpen && <FeedbackNotice message={notice} />}
    {!copilot && guideOpen && <Modal title="安装 Codex CLI" onClose={() => { if (!busy) setGuideOpen(false) }}>
      <div className="team-form">
        <p>已安装 Node.js 和 npm 时，可在终端执行下方命令。也可从官方指南选择 Windows 安装方式。</p>
        <div className="machine-copy"><code>{codexInstallCommand}</code><Button type="button" variant="outline" disabled={busy}
          onClick={() => void run(async () => { await api.copyText(codexInstallCommand); setNotice('已复制安装命令。') })}>复制命令</Button></div>
        <p>安装后在终端运行 <code>codex</code> 并按提示登录，再回到这里重新检测。</p>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        {notice && <FeedbackNotice message={notice} />}
        <div className="team-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={() => void run(() => api.openLink(codexCliGuide))}>打开官方指南</Button>
          {api.checkCodex && <Button type="button" variant="primary" disabled={busy} onClick={() => void run(async () => {
            await api.checkCodex()
            await refreshCatalog()
            setGuideOpen(false)
            setNotice('已重新检测 Codex。')
          })}>重新检测</Button>}
        </div>
      </div>
    </Modal>}
    {pathOpen && <Modal title={`配置 ${label} CLI 路径`} onClose={() => { if (!busy) setPathOpen(false) }}><p>指定本机 {label} CLI 的完整路径，留空时自动检测。</p><label className="machine-path-label">CLI 路径<Input autoFocus value={executable} placeholder="自动检测" onChange={e => setExecutable(e.target.value)} /></label>
      {copilot && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => { const value = await api.chooseMachineRuntimeExecutable?.(); if (value) setExecutable(value) })}>选择程序</Button>}
      <p className="machine-note">在 Windows PowerShell 中运行以下命令查找路径。</p>{[`where.exe ${command}`, `(Get-Command ${command}).Source`].map(line => <div className="machine-copy" key={line}><code>{line}</code><Button className="secondary-button" onClick={() => void api.copyText(line)}>复制</Button></div>)}{error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}<div className="team-actions"><Button className="secondary-button" disabled={busy} onClick={() => void save({ executable: null }).then(ok => { if (ok) { setExecutable(''); setPathOpen(false) } })}>恢复自动检测</Button><Button className="secondary-button" disabled={busy} onClick={() => setPathOpen(false)}>取消</Button><Button className="team-primary" disabled={busy} onClick={() => void save({ executable: executable.trim() || null }).then(ok => { if (ok) setPathOpen(false) })}>保存</Button></div></Modal>}
  </section>
}




