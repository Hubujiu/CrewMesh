import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from './ui-kit/icons'
import type { MachineRun, MachineRunStatus, TeamMachine } from '../../shared/machines'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { Modal } from './Modal'
import './machine-runs.css'

type Props = { api: AssistantApi; snapshot: Snapshot; machine: TeamMachine; refresh: (quiet?: boolean) => Promise<void> }
const labels: Record<MachineRunStatus, string> = { queued: '排队中', running: '运行中', suspended: '已交给工具', completed: '已完成', failed: '失败', interrupted: '已中断', cancelled: '已取消' }
const pending = (run: Pick<MachineRun, 'status'>) => run.status === 'queued' || run.status === 'running'

export function MachineRuns({ api, snapshot, machine, refresh }: Props) {
  const actor = snapshot.account.current?.id
  const agents = snapshot.agents.filter(agent => agent.authorization.ownerId === actor && agent.authorization.canStart && !agent.authorization.archived && snapshot.workspace.spaces.some(space => space.id === agent.authorization.spaceId && !space.archived && !!space.role))
  const runs = (snapshot.workspace.machineRuns ?? []).filter(run => run.machineId === machine.id).sort((a, b) => b.createdAt - a.createdAt)
  const hasPending = runs.some(pending)
  const [agentId, setAgentId] = useState('')
  const [prompt, setPrompt] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<(typeof runs)[number]>()
  const [details, setDetails] = useState<{ loading: boolean; run?: MachineRun; error?: string }>()
  const detailRequest = useRef(0)
  const request = useRef<{ key: string; id: string } | undefined>(undefined)
  useEffect(() => { setAgentId(''); setPrompt(''); setError(''); setConfirm(undefined); setDetails(undefined); detailRequest.current++; request.current = undefined }, [machine.id])
  useEffect(() => {
    if (!hasPending) return
    const timer = window.setInterval(() => { void refresh(true) }, 5000)
    return () => window.clearInterval(timer)
  }, [hasPending, refresh])
  if (!snapshot.workspace.supportsMachineRuns) return null
  const selected = agents.some(agent => agent.id === agentId) ? agentId : ''
  async function create() {
    const text = prompt.trim()
    const key = JSON.stringify([machine.id, selected, text])
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    setWorking(true); setError('')
    try {
      await api.workspaceCommand({ type: 'machine.run.create', machineId: machine.id, agentId: selected, prompt: text, requestId: request.current.id })
      request.current = undefined; setPrompt(''); await refresh(true)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '提交失败，请重试。') } finally { setWorking(false) }
  }
  async function cancel(id: string) {
    setWorking(true); setError('')
    try { await api.workspaceCommand({ type: 'machine.run.cancel', id }); setConfirm(undefined); await refresh(true) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '取消失败，请重试。') } finally { setWorking(false) }
  }
  async function open(id: string) {
    const sequence = ++detailRequest.current
    setDetails({ loading: true })
    try {
      const result = await api.workspaceCommand({ type: 'machine.run.open', id })
      if (sequence !== detailRequest.current) return
      setDetails(result.machineRun ? { loading: false, run: result.machineRun } : { loading: false, error: '未找到运行详情。' })
    } catch (cause) { if (sequence === detailRequest.current) setDetails({ loading: false, error: cause instanceof Error ? cause.message : '无法读取运行详情，请重试。' }) }
  }
  return <section className="machine-runs" aria-label="远程 Agent 运行">
    <div className="machine-runs-heading"><div><h2>远程 Agent 运行</h2><p>在这台机器上运行你拥有的 Agent。</p></div><Button size="sm" className="secondary-button" disabled={working} onClick={() => void refresh()}><RefreshCw size={14} />刷新</Button></div>
    <p className="machine-runs-status">运行服务：{machine.acceptsRuns ? '已启用' : '未启用'} · 机器{machine.status === 'online' ? '在线' : '离线'}</p>
    {!machine.acceptsRuns && <p className="machine-runs-hint">在目标 Windows 机器的“设置 → 机器 → 本机 → CrewMesh CLI”中启用远程运行，或运行 <code>CrewMeshCli.cmd machine runner enable</code>。</p>}
    <div className="machine-runs-form"><label>Agent<Select value={selected} disabled={working} onChange={event => { setAgentId(event.target.value); request.current = undefined }}><option value="">选择 Agent</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select></label><label>任务提示<Textarea value={prompt} disabled={working} maxLength={32000} onChange={event => { setPrompt(event.target.value); request.current = undefined }} placeholder="描述要在远程机器上完成的任务" rows={4} /></label><div><Button size="sm" className="team-primary" disabled={working || !machine.acceptsRuns || machine.status !== 'online' || !selected || !prompt.trim()} onClick={() => void create()}>开始运行</Button>{!agents.length && <span className="machine-runs-note">没有可运行的自有 Agent。</span>}</div></div>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    <h3>运行记录</h3>
    {!runs.length && <p className="machine-runs-note">暂无运行记录</p>}
    {runs.map(run => <article className="machine-run" key={run.id}><div className="machine-run-heading"><div><strong>{run.agentName}</strong><span className={`machine-run-status machine-run-status-${run.status}`}>{labels[run.status]}</span></div><span>{new Date(run.createdAt).toLocaleString()}</span></div><p className="machine-run-prompt">{run.promptPreview}</p><div className="machine-run-actions"><Button size="sm" className="secondary-button" onClick={() => void open(run.id)}>查看运行</Button>{pending(run) && <Button size="sm" className="secondary-button" disabled={working} onClick={() => setConfirm(run)}>取消运行</Button>}</div></article>)}
    {confirm && <Modal title="取消远程运行" onClose={() => setConfirm(undefined)}><p>确定取消 {confirm.agentName} 的运行？</p>{error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}<div className="team-actions"><Button className="secondary-button" onClick={() => setConfirm(undefined)}>返回</Button><Button className="team-primary" disabled={working} onClick={() => void cancel(confirm.id)}>取消运行</Button></div></Modal>}
    {details && <Modal title="运行详情" onClose={() => { detailRequest.current++; setDetails(undefined) }} className="machine-run-detail">{details.loading ? <LoadingSkeleton label="正在加载运行详情…" /> : details.error ? <p className="team-inline-error" role="alert" data-feedback="error">{details.error}</p> : details.run && <><p><strong>{details.run.agentName}</strong> · {labels[details.run.status]}</p><h3>任务提示</h3><p className="machine-run-prompt">{details.run.prompt}</p><h3>运行输出</h3>{details.run.output ? <pre>{details.run.output}</pre> : <p className="machine-runs-note">暂无输出</p>}</>}</Modal>}
  </section>
}
