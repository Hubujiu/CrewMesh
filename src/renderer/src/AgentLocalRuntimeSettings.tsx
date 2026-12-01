import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { defaultTurnTimeoutMinutes, maxTurnTimeoutMinutes } from '../../shared/assistant'
import type { AgentProfile } from '../../shared/assistant'
import { defaultAgentQueueTimeoutHours, validateAgentRunLimits } from '../../shared/agent-local-runtime'
import type { AgentLocalRuntimeField, AgentWorkHours } from '../../shared/agent-local-runtime'
import { isCodexParameterKey, validateCodexEnvironment, validateCodexParameters } from '../../shared/codex-launch'
import { copilotParameterOptions, validateCopilotParameters } from '../../shared/copilot-launch'
import { Button } from './ui-kit/Button'
import { RuntimeParameterEditor } from './PasteCodexParameters'
import { Input } from './ui-kit/Input'
import { TimeField } from './ui-kit/TimeField'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import { Checkbox } from './ui-kit/Checkbox'
import './codex-machine-settings.css'

type Environment = { name: string; value?: string; savedName?: string }
function parameterAvailable(key: string, copilot: boolean) {
  return copilot ? Object.hasOwn(copilotParameterOptions, key) : isCodexParameterKey(key)
}
const weekdays = [[1, '周一'], [2, '周二'], [3, '周三'], [4, '周四'], [5, '周五'], [6, '周六'], [0, '周日']] as const
const concurrencyChoices = Array.from({ length: 20 }, (_, index) => index + 1)

function defaultWorkHours(): AgentWorkHours {
  return { enabled: false, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
}

export function AgentLocalRuntimeSettings({ api, agent, machineCapacity, workspace, timeoutMinutes, changeTimeout }: {
  api: AssistantApi; agent: Snapshot['agents'][number]; machineCapacity: number; workspace: ReactNode
  timeoutMinutes?: number; changeTimeout: (next: number | undefined) => void
}) {
  const settings = agent.localRuntime
  const copilot = agent.runtime.runtimeId === 'copilot'
  const pi = agent.runtime.runtimeId === 'pi'
  const [parameters, setParameters] = useState((settings?.parameters ?? []).filter(row => parameterAvailable(row.key, copilot)))
  const [environment, setEnvironment] = useState<Environment[]>((settings?.environment ?? []).map(name => ({ name, savedName: name })))
  const [task, setTask] = useState(settings?.limits?.taskConcurrency?.toString() ?? '')
  const [chat, setChat] = useState(settings?.limits?.chatConcurrency?.toString() ?? '')
  const [queue, setQueue] = useState(settings?.limits?.queueTimeoutHours?.toString() ?? '')
  const [hours, setHours] = useState(() => settings?.limits?.workHours ?? defaultWorkHours())
  const [inheritanceDraft, setInheritanceDraft] = useState<Partial<Record<AgentLocalRuntimeField, 'parent' | 'local'>>>({})
  const inheritance = agent.localRuntimeInheritance
  const status = (field: AgentLocalRuntimeField) => inheritanceDraft[field] ?? inheritance?.[field]
  const inherited = (field: AgentLocalRuntimeField) => status(field) === 'parent' || status(field) === 'unavailable'
  const restoring = (field: AgentLocalRuntimeField) => inheritanceDraft[field] === 'parent' && inheritance?.[field] === 'local'
  const source = agent.authorization.skillSource?.name ?? '原 Agent'
  const fieldNames: Record<AgentLocalRuntimeField, string> = { parameters: '自定义参数', environment: '环境变量', workHours: '工作时间' }
  const inheritanceControl = (field: AgentLocalRuntimeField) => agent.authorization.isVariant && inheritance && <div className="team-inline"><span>{inherited(field) ? (status(field) === 'unavailable' ? '原 Agent 不可用' : `继承 · ${source}`) : '使用分身设置'}</span><Button type="button" className="secondary-button" disabled={busy} aria-label={`${inherited(field) ? '自定义' : '恢复继承'}${fieldNames[field]}`} onClick={() => setInheritanceDraft(previous => ({ ...previous, [field]: inherited(field) ? 'local' : 'parent' }))}>{inherited(field) ? '自定义' : '恢复继承'}</Button></div>
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const workHoursDescription = useId()
  const saved = JSON.stringify(settings ?? {})
  useEffect(() => {
    const current = JSON.parse(saved) as NonNullable<AgentProfile['localRuntime']>
    setParameters((current.parameters ?? []).filter(row => parameterAvailable(row.key, copilot)))
    setEnvironment((current.environment ?? []).map(name => ({ name, savedName: name })))
    setTask(current.limits?.taskConcurrency?.toString() ?? '')
    setChat(current.limits?.chatConcurrency?.toString() ?? '')
    setQueue(current.limits?.queueTimeoutHours?.toString() ?? '')
    setHours(current.limits?.workHours ?? defaultWorkHours())
  }, [saved, copilot])
  const updateLocalRuntime = api.setAgentLocalRuntime
  async function save() {
    if (!updateLocalRuntime) return
    setError(''); setNotice('')
    try {
      const validParameters = pi || inherited('parameters') ? undefined : (copilot ? validateCopilotParameters : validateCodexParameters)(parameters)
      const validEnvironment = pi || inherited('environment') ? undefined : validateCodexEnvironment(environment.map(row => ({ name: row.name.trim(), ...(row.value !== undefined ? { value: row.value } : {}) })))
      if (validEnvironment) environment.forEach((row, index) => {
        if (!row.value && (row.value !== undefined || validEnvironment[index].name !== row.savedName?.toUpperCase())) throw new Error('新变量或重命名的变量需要填写值。')
      })
      if (!inherited('workHours') && hours.enabled) {
        if (!hours.days.length) throw new Error('请至少选择一个工作日。')
        if (!hours.start || !hours.end || hours.start === hours.end) throw new Error('请填写两个不同的开始和结束时间。')
      }
      if (queue && (!Number.isInteger(Number(queue)) || Number(queue) < 1 || Number(queue) > 168)) throw new Error('排队超时时间须为 1–168 小时。')
      const savedHours = settings?.limits?.workHours
      const limits = validateAgentRunLimits({
        taskConcurrency: task ? Number(task) : undefined,
        chatConcurrency: chat ? Number(chat) : undefined,
        queueTimeoutHours: queue ? Number(queue) : undefined,
        workHours: inherited('workHours') ? savedHours : hours.enabled ? hours : savedHours && { ...savedHours, enabled: false },
      })
      setBusy(true)
      const result = await updateLocalRuntime(agent.id, { ...(validParameters ? { parameters: validParameters } : {}), ...(validEnvironment ? { environment: validEnvironment } : {}), limits, ...(Object.keys(inheritanceDraft).length ? { inheritance: inheritanceDraft } : {}) })
      setInheritanceDraft({})
      setParameters(result.parameters ?? [])
      setEnvironment((result.environment ?? []).map(name => ({ name, savedName: name })))
      setHours(result.limits?.workHours ?? defaultWorkHours())
      setNotice('本机运行设置已保存。')
    } catch (e) { setError(e instanceof Error ? e.message : '无法保存本机运行设置。') } finally { setBusy(false) }
  }
  return <div className="agent-local-runtime">
    {updateLocalRuntime && <>
    {!pi && <div className="agent-runtime-card">
    <div className="codex-settings-section"><strong>环境变量</strong>{inheritanceControl('environment')}
      {inherited('environment') ? <p>{restoring('environment') ? '保存后将跟随原 Agent。' : status('environment') === 'unavailable' ? '无法显示继承的变量。' : (agent.inheritedLocalRuntime?.environment?.length ? agent.inheritedLocalRuntime.environment.join('、') + '（值已隐藏）' : '没有继承的环境变量。')}</p> : <><p className="machine-note">在 {copilot ? 'Copilot' : 'Codex'} 启动时注入，覆盖机器的同名变量。已保存的值会加密，留空保留原值。</p>
      {environment.map((row, index) => <div className="codex-setting-inputs" key={index}><Input aria-label={`Agent 环境变量名 ${index + 1}`} placeholder="变量名" value={row.name} onChange={e => setEnvironment(environment.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} /><Input aria-label={`Agent 环境变量值 ${index + 1}`} type="password" autoComplete="off" placeholder={row.savedName ? '已保存，输入以替换' : '变量值'} value={row.value ?? ''} onChange={e => setEnvironment(environment.map((item, i) => i === index ? { ...item, value: e.target.value || (item.savedName ? undefined : '') } : item))} /><Button type="button" className="secondary-button" aria-label={`删除 Agent 环境变量 ${index + 1}`} onClick={() => setEnvironment(environment.filter((_, i) => i !== index))}>删除</Button></div>)}
      <Button type="button" className="secondary-button" disabled={busy || environment.length >= 32} onClick={() => setEnvironment([...environment, { name: '', value: '' }])}>＋ 添加变量</Button></>}
    </div>
    <div className="codex-settings-section"><strong>自定义参数</strong>{inheritanceControl('parameters')}
      {inherited('parameters') ? <p>{restoring('parameters') ? '保存后将跟随原 Agent。' : status('parameters') === 'unavailable' ? '无法显示继承的参数。' : (agent.inheritedLocalRuntime?.parameters?.length ? agent.inheritedLocalRuntime.parameters.filter(row => parameterAvailable(row.key, copilot)).map(row => `${row.key} = ${row.value}`).join('、') || '没有此 Runtime 的继承参数。' : '没有继承的自定义参数。')}</p> : <>
      <p className="machine-note">覆盖机器的同名 Runtime 参数。批量粘贴时每行输入一项。</p>
      <RuntimeParameterEditor agent copilot={copilot} parameters={parameters} change={setParameters} disabled={busy} /></>}
    </div></div>}
    <div className="agent-runtime-card agent-work-hours">
      <div className="agent-setting-row"><span>指定工作时间</span>
        <Switch size="sm" type="button" aria-label="指定工作时间" aria-describedby={workHoursDescription}
          checked={inherited('workHours') ? !!agent.inheritedLocalRuntime?.limits?.workHours?.enabled : hours.enabled} disabled={busy || inherited('workHours')} onCheckedChange={enabled => setHours(previous => ({ ...previous, enabled }))} />
      </div>
      {inheritanceControl('workHours')}
      {inherited('workHours') && <p>{restoring('workHours') ? '保存后将跟随原 Agent。' : status('workHours') === 'unavailable' ? '无法显示继承的工作时间。' : agent.inheritedLocalRuntime?.limits?.workHours?.enabled ? `${agent.inheritedLocalRuntime.limits.workHours.days.map(day => weekdays.find(item => item[0] === day)?.[1]).join('、')} ${agent.inheritedLocalRuntime.limits.workHours.start}–${agent.inheritedLocalRuntime.limits.workHours.end} · ${agent.inheritedLocalRuntime.limits.workHours.timeZone}` : '未指定工作时间。'}</p>}
      <p id={workHoursDescription}>新运行仅在工作时段内启动。时段外的请求排队至下次开放或超时，已启动的运行继续执行。</p>
      {!inherited('workHours') && hours.enabled && <fieldset className="agent-work-hours-fields" disabled={busy}>
        <legend>工作日</legend>
        <div className="agent-work-days">{weekdays.map(([day, label]) => <label key={day}>
          <Checkbox size="sm" type="button" checked={hours.days.includes(day)} onCheckedChange={checked => setHours(previous => ({
            ...previous, days: checked === true ? [...previous.days, day].sort((a, b) => a - b) : previous.days.filter(value => value !== day),
          }))} />{label}
        </label>)}</div>
        <div className="agent-work-times">
          <label>开始时间<TimeField size="sm" label="开始时间" value={hours.start} onValueChange={start => setHours({ ...hours, start })} /></label>
          <label>结束时间<TimeField size="sm" label="结束时间" value={hours.end} onValueChange={end => setHours({ ...hours, end })} /></label>
        </div>
        <p>时区 {hours.timeZone}。结束早于开始时跨到次日。</p>
      </fieldset>}
    </div></>}
    <div className="agent-runtime-card agent-run-limits">
      {workspace}
      {updateLocalRuntime && ([['执行指派的任务', task, setTask], ['聊天对话', chat, setChat]] as const).map(([label, value, change]) => <label className="agent-setting-row" key={label}>
        <span>最大并发数<small>{label}</small></span>
        <Select aria-label={`最大并发数（${label}）`} value={value} disabled={busy} onChange={event => change(event.target.value)}>
          <option value="">默认 · {machineCapacity}</option>
          {concurrencyChoices.map(count => <option key={count} value={count}>{count}</option>)}
        </Select>
      </label>)}
      <label className="agent-setting-row"><span>单次运行的最长时间</span>
        <span className="agent-time-control"><Input variant="sm" aria-label="单次运行的最长时间（分钟）" type="number" min={1} max={maxTurnTimeoutMinutes}
          placeholder={String(defaultTurnTimeoutMinutes)} value={timeoutMinutes ?? ''} onChange={event => changeTimeout(event.target.value ? event.target.valueAsNumber : undefined)} /><span>分钟</span></span>
      </label>
      {updateLocalRuntime && <label className="agent-setting-row"><span>排队超时时间</span>
        <span className="agent-time-control"><Input variant="sm" aria-label="排队超时时间（小时）" type="number" min={1} max={168}
          placeholder={String(defaultAgentQueueTimeoutHours)} value={queue} onChange={event => setQueue(event.target.value)} /><span>小时</span></span>
      </label>}
    </div>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}
    {updateLocalRuntime && <div className="agent-local-runtime-actions">
      <Button type="button" className="secondary-button" disabled={busy} onClick={() => void save()}>保存本机运行设置</Button>
      <p>工作目录和单次运行时长通过面板底部保存。</p>
    </div>}
  </div>
}

