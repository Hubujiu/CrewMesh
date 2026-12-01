import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import type { LocalRunPolicy } from '../../shared/local-run-policy'
import { defaultLocalRunPolicy, maxSessionIdleMinutes, maxSessionLifetimeMinutes } from '../../shared/local-run-policy'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'

type NumberFields = Pick<LocalRunPolicy, 'maxConcurrent' | 'sessionIdleMinutes' | 'sessionLifetimeMinutes' | 'minFreeMemoryMiB'>

function parseNumbers(values: { concurrent: string; idle: string; lifetime: string; memory: string }): NumberFields | undefined {
  const maxConcurrent = Number(values.concurrent), minFreeMemoryMiB = Number(values.memory)
  const sessionIdleMinutes = Number(values.idle), sessionLifetimeMinutes = Number(values.lifetime)
  const valid = Number.isInteger(maxConcurrent) && maxConcurrent >= 1 && maxConcurrent <= 20
    && Number.isInteger(minFreeMemoryMiB) && minFreeMemoryMiB >= 0 && minFreeMemoryMiB <= 1048576
    && Number.isInteger(sessionIdleMinutes) && sessionIdleMinutes >= 0 && sessionIdleMinutes <= maxSessionIdleMinutes
    && Number.isInteger(sessionLifetimeMinutes) && sessionLifetimeMinutes >= 1 && sessionLifetimeMinutes <= maxSessionLifetimeMinutes
  return valid ? { maxConcurrent, sessionIdleMinutes, sessionLifetimeMinutes, minFreeMemoryMiB } : undefined
}

export function MachineRunSettings({ api, execution }: { api: AssistantApi; execution: Snapshot['localExecution'] }) {
  const policy = execution.policy
  const [draft, setDraft] = useState<LocalRunPolicy | undefined>(policy)
  const [concurrent, setConcurrent] = useState(String(policy?.maxConcurrent ?? defaultLocalRunPolicy.maxConcurrent))
  const [idle, setIdle] = useState(String(policy?.sessionIdleMinutes ?? defaultLocalRunPolicy.sessionIdleMinutes))
  const [lifetime, setLifetime] = useState(String(policy?.sessionLifetimeMinutes ?? defaultLocalRunPolicy.sessionLifetimeMinutes))
  const [memory, setMemory] = useState(String(policy?.minFreeMemoryMiB ?? 0))
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const pending = useRef(false)
  useEffect(() => {
    if (!policy || pending.current) return
    setDraft(policy); setConcurrent(String(policy.maxConcurrent)); setMemory(String(policy.minFreeMemoryMiB))
    setIdle(String(policy.sessionIdleMinutes)); setLifetime(String(policy.sessionLifetimeMinutes))
  }, [policy?.maxConcurrent, policy?.sessionIdleMinutes, policy?.sessionLifetimeMinutes, policy?.memoryGuard, policy?.minFreeMemoryMiB, policy?.loadGuard, policy?.loadPolicy, policy?.allowWorkflows])

  // Settings save automatically: toggles and selects immediately, numbers after a short pause.
  useEffect(() => {
    if (!draft || !policy || !api.setLocalRunPolicy) return
    const numbers = parseNumbers({ concurrent, idle, lifetime, memory })
    if (!numbers) { setFeedback('请输入有效范围内的整数：并发数 1–20，内存阈值 0–1048576 MiB。'); return }
    const next: LocalRunPolicy = { ...draft, ...numbers }
    const changed = (Object.keys(next) as (keyof LocalRunPolicy)[]).some(key => next[key] !== policy[key])
    if (!changed) { setFeedback(value => value.startsWith('请输入') ? '' : value); return }
    pending.current = true
    const timer = window.setTimeout(() => {
      setSaving(true); setFeedback('')
      void api.setLocalRunPolicy!(next)
        .then(() => setFeedback('已自动保存。'))
        .catch(() => setFeedback('无法保存任务运行设置，请重试。'))
        .finally(() => { pending.current = false; setSaving(false) })
    }, 600)
    return () => { window.clearTimeout(timer); pending.current = false }
  }, [api, draft, policy, concurrent, idle, lifetime, memory])

  if (!draft || !policy) return null
  function update(patch: Partial<LocalRunPolicy>) { setDraft(value => value && { ...value, ...patch }); setFeedback('') }
  return <section className="machine-run-settings" aria-labelledby="machine-run-title">
    <div className="machine-section-heading"><h3 id="machine-run-title">任务运行设置</h3>{(saving || feedback) && <span className="machine-run-feedback" role="status" data-feedback="info">{saving ? '正在保存…' : feedback}</span>}</div>
    <div className="machine-run-card">
      <div className="machine-run-row"><label htmlFor="run-concurrent">最大并发运行任务数</label><Input id="run-concurrent" type="number" min={1} max={20} step={1} required value={concurrent} onChange={event => { setConcurrent(event.target.value); setFeedback('') }} /></div>
      <div className="machine-run-row"><div><label htmlFor="run-session-idle">持久会话空闲回收时间</label><small id="run-session-idle-help">本机 Codex 会话空闲达到设定时间后释放进程。填 0 可在每轮结束后释放。</small></div><div className="machine-run-value"><Input id="run-session-idle" aria-describedby="run-session-idle-help" type="number" min={0} max={maxSessionIdleMinutes} step={1} required value={idle} onChange={event => { setIdle(event.target.value); setFeedback('') }} /><span>分钟</span></div></div>
      <div className="machine-run-row"><div><label htmlFor="run-session-lifetime">持久会话最大存活时间</label><small id="run-session-lifetime-help">到期后释放空闲进程或等待本轮结束。下次发送会继续原对话。</small></div><div className="machine-run-value"><Input id="run-session-lifetime" aria-describedby="run-session-lifetime-help" type="number" min={1} max={maxSessionLifetimeMinutes} step={1} required value={lifetime} onChange={event => { setLifetime(event.target.value); setFeedback('') }} /><span>分钟</span></div></div>
      <div className="machine-run-group"><div className="machine-run-row"><div><label htmlFor="run-memory-guard">可用内存保护</label><small>开启后，可用内存不足时暂停启动新任务。</small></div><Switch id="run-memory-guard" checked={draft.memoryGuard} onCheckedChange={checked => update({ memoryGuard: checked })} /></div>
        <div className="machine-run-subrow"><div><label htmlFor="run-memory">最低可用内存</label><small>可用内存低于此值时，新任务等待。</small></div><div className="machine-run-value"><Input id="run-memory" type="number" min={0} max={1048576} step={1} required value={memory} disabled={!draft.memoryGuard} onChange={event => { setMemory(event.target.value); setFeedback('') }} /><span>MiB</span></div></div></div>
      <div className="machine-run-group"><div className="machine-run-row"><div><label htmlFor="run-load-guard">CPU 使用率保护</label><small>开启后，CPU 使用率过高时暂停启动新任务。</small></div><Switch id="run-load-guard" checked={draft.loadGuard} onCheckedChange={checked => update({ loadGuard: checked })} /></div>
        <div className="machine-run-subrow"><div><label htmlFor="run-load-policy">保护策略</label><small>选择适合当前使用场景的保护档位。</small></div><Select id="run-load-policy" value={draft.loadPolicy} disabled={!draft.loadGuard} onChange={event => update({ loadPolicy: event.target.value as LocalRunPolicy['loadPolicy'] })}><option value="conservative">保守</option><option value="balanced">均衡推荐</option><option value="performance">性能优先</option></Select></div></div>
      <div className="machine-run-row"><div><label htmlFor="run-workflows">允许在此机器上运行工作流</label><small>控制本机桌面和配对后台服务是否启动新工作流。关闭后远程工作流保持排队，已开始的工作可完成；升级后的团队服务仍可运行普通远程任务。</small></div><Switch id="run-workflows" checked={draft.allowWorkflows} onCheckedChange={checked => update({ allowWorkflows: checked })} /></div>
    </div>
  </section>
}
