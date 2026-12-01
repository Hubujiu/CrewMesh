import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { CodexApprovalDecision } from '../../shared/assistant'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'

type Request = NonNullable<Snapshot['pendingApproval']>[number]
const labels: Record<CodexApprovalDecision, string> = { accept: '允许本次', acceptForSession: '允许此运行期间', decline: '拒绝', cancel: '停止' }
const grantLabels = { network: '网络访问', read: '读取', write: '写入' } as const

export function CodexApproval({ api, request, runtimeLabel }: { api: AssistantApi; request: Request; runtimeLabel: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const isPermissions = request.kind === 'permissions'
  async function answer(decision: CodexApprovalDecision) {
    if (!api.answerCodexApproval || busy) return
    const allowing = decision === 'accept' || decision === 'acceptForSession'
    if (isPermissions && allowing && !selected.length) return
    setBusy(true); setError('')
    try { await api.answerCodexApproval({ conversationId: request.conversationId, turnId: request.turnId, id: request.id, decision, ...(isPermissions && allowing ? { grantIds: selected } : {}) }) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  return <section className="codex-question codex-approval team-card" aria-label={`${runtimeLabel} 审批请求`}>
    <strong>{isPermissions ? '请求额外权限' : request.kind === 'command' ? '请求运行命令' : request.kind === 'file' ? request.fileOperation === 'read' ? '请求读取文件' : '请求修改文件' : '请求网络访问'}</strong>
    <p role="status" data-feedback="info">{runtimeLabel} 正在等待你的决定</p>
    {request.reason && <p>{request.reason}</p>}
    {request.command && <div><b>命令</b><pre>{request.command}</pre></div>}
    {request.cwd && <div><b>工作目录</b><pre>{request.cwd}</pre></div>}
    {!!request.paths?.length && <div><b>文件路径</b>{request.paths.map((path, index) => <pre key={index}>{path}</pre>)}</div>}
    {request.host && <div><b>网络主机</b><pre>{request.protocol ? `${request.protocol}://` : ''}{request.host}</pre></div>}
    {request.environmentId && <div><b>运行环境标识</b><pre>{request.environmentId}</pre></div>}
    {isPermissions && <fieldset className="codex-grants"><legend>选择要允许的权限</legend><p>仅授予勾选的权限。</p>
      {request.grants?.map(grant => <label className="codex-grant" key={grant.id}>
        <Checkbox checked={selected.includes(grant.id)} disabled={busy} onCheckedChange={checked => setSelected(current => checked === true ? [...current, grant.id] : current.filter(id => id !== grant.id))} />
        <span><b>{grant.kind === 'network' ? '允许联网（请求未指定目的地）' : grantLabels[grant.kind]}</b>{grant.kind !== 'network' && <code>{grant.target}</code>}</span>
      </label>)}
      {!request.grants?.length && <p>没有可选择的权限。</p>}
    </fieldset>}
    {!!request.limitations?.length && <div className="codex-limitations"><b>适用限制</b><p>以下限制由运行环境指定，不能在此修改：</p><ul>{request.limitations.map((limitation, index) => <li key={index}><code>{limitation}</code></li>)}</ul></div>}
    {request.choices.includes('acceptForSession') && <p className="codex-approval-scope">“此运行期间”适用于当前原生运行时进程。该进程在本轮结束时退出。</p>}
    {error && <p role="alert" className="team-inline-error" data-feedback="error">{error}</p>}
    <div className="codex-approval-actions">{request.choices.map(choice => <Button key={choice} type="button" className="secondary-button" disabled={busy || !api.answerCodexApproval || (isPermissions && (choice === 'accept' || choice === 'acceptForSession') && !selected.length)} onClick={() => void answer(choice)}>{isPermissions && choice === 'accept' ? '允许本轮' : labels[choice]}</Button>)}</div>
  </section>
}
