import { FeedbackNotice } from './Feedback'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { formatError } from './workspace-ui'
import { useLayoutEffect, useRef, useState } from 'react'
import { CodeXml, Eye, History, Maximize2 } from './ui-kit/icons'
import type { AgentInstructionVersion } from '../../shared/workspace'
import { MarkdownPreview } from './MarkdownEditor'
import { Modal } from './Modal'
import { InstructionUsage, useInstructionTokenCount } from './InstructionUsage'
import { InstructionTranslationControl } from './InstructionTranslationControl'
import type { InstructionTranslationControls } from './InstructionTranslationControl'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import './agent-instructions.css'

type InstructionHistory = { currentRevision: string; versions: AgentInstructionVersion[] }

export function AgentInstructionEditor({ value, dirty, pending, stale, saved, source, error, change, save, reload, inherit, history, load, translation }: {
  value: string; dirty: boolean; pending: boolean; stale: boolean; saved: boolean; source?: string; error?: string
  change: (value: string) => void; save?: () => void; reload: () => void; inherit?: () => void
  history?: () => Promise<InstructionHistory>; load: (value: string) => void
  translation?: InstructionTranslationControls
}) {
  const [expanded, setExpanded] = useState(false)
  const [preview, setPreview] = useState(false)
  const [confirm, setConfirm] = useState<'inherit' | 'reload'>()
  const [showHistory, setShowHistory] = useState(false)
  const [historyData, setHistoryData] = useState<InstructionHistory>()
  const [historyError, setHistoryError] = useState('')
  const [versionId, setVersionId] = useState('')
  const [confirmVersion, setConfirmVersion] = useState(false)
  const expandButton = useRef<HTMLButtonElement>(null)
  const historyButton = useRef<HTMLButtonElement | null>(null)
  const focusAfterClose = useRef<HTMLButtonElement | null>(null)
  const historyRequest = useRef(0)
  const version = historyData?.versions.find(item => item.id === versionId)
  const tokens = useInstructionTokenCount(value)

  useLayoutEffect(() => {
    const target = focusAfterClose.current
    if (!target) return
    focusAfterClose.current = null
    if (target.isConnected) target.focus({ preventScroll: true })
  }, [expanded, showHistory])

  function closeExpanded() {
    focusAfterClose.current = expandButton.current
    setExpanded(false)
  }

  function openHistory() {
    if (!history) return
    setShowHistory(true)
    setHistoryData(undefined)
    setHistoryError('')
    setConfirmVersion(false)
    const request = ++historyRequest.current
    void history().then(result => {
      if (historyRequest.current !== request) return
      setHistoryData(result)
      setVersionId(result.currentRevision)
    }, error => {
      if (historyRequest.current === request) setHistoryError(formatError(error))
    })
  }

  function closeHistory() {
    historyRequest.current++
    focusAfterClose.current = historyButton.current
    setShowHistory(false)
  }

  function loadVersion() {
    if (!version) return
    if (dirty && !confirmVersion) { setConfirmVersion(true); return }
    load(version.instructions)
    setPreview(false)
    closeHistory()
  }

  function editor(full: boolean) {
    return <div className="agent-instruction-editor" aria-label={full ? '展开的指令编辑器' : '指令编辑器'}>
      <div className="agent-instruction-toolbar">
        <div className="agent-instruction-tools" role="group" aria-label="指令视图">
          <Button type="button" size="sm" variant="ghost" aria-pressed={!preview} onClick={() => setPreview(false)}><CodeXml size={15} />编辑源码</Button>
          <Button type="button" size="sm" variant="ghost" aria-pressed={preview} onClick={() => setPreview(true)}><Eye size={15} />Markdown 预览</Button>
          {translation && <InstructionTranslationControl {...translation} pending={pending} />}
          {history && <Button type="button" size="sm" variant="ghost" onClick={event => { historyButton.current = event.currentTarget; openHistory() }}><History size={15} />指令历史</Button>}
        </div>
        <div className="agent-instruction-tools">
          <InstructionUsage value={value} limit={24_000} tokens={tokens} />
          {!full && <Button type="button" size="icon" variant="ghost" ref={expandButton} aria-label="展开指令编辑器" title="展开指令编辑器" onClick={() => setExpanded(true)}><Maximize2 size={16} /></Button>}
        </div>
      </div>
      {preview ? <div className="agent-instruction-preview" aria-label="指令 Markdown 预览" tabIndex={0} data-initial-focus={full ? '' : undefined}><MarkdownPreview value={value} /></div>
        : <Textarea aria-label={full ? '展开的 Agent 指令' : 'Agent 指令'} rows={full ? 17 : 6} maxLength={24_000} disabled={pending} data-initial-focus={full ? '' : undefined}
          placeholder="描述 Agent 的职责、工作方式与约束。" value={value} onChange={event => change(event.target.value)} />}
      {stale && <div className="agent-instruction-warning" role="alert" data-feedback="error">指令已在其他位置修改。当前草稿仍保留。<Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirm('reload')}>载入当前指令</Button></div>}
      {full && error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="agent-instruction-footer">
        <div className="agent-instruction-tools">{source && <span className="agent-instruction-source">{source}</span>}{saved && <FeedbackNotice tone="success" message="指令已保存" />}</div>
        <div className="agent-instruction-tools">
          {inherit && <Button type="button" variant="outline" size="sm" disabled={pending || stale} onClick={() => dirty ? setConfirm('inherit') : inherit()}>恢复继承</Button>}
          {save && <Button type="button" variant="primary" size="sm" disabled={pending || stale || !dirty} onClick={save}>保存指令</Button>}
        </div>
      </div>
    </div>
  }

  return <>
    {editor(false)}
    {expanded && <Modal title="编辑 Agent 指令" className="agent-instruction-dialog" onClose={closeExpanded}>{editor(true)}</Modal>}
    {showHistory && <Modal title="指令历史" className="agent-instruction-dialog" onClose={closeHistory}>
      <div className="agent-instruction-editor">
        {historyError ? <div className="agent-instruction-warning" role="alert" data-feedback="error">{historyError}<Button type="button" size="sm" variant="outline" onClick={openHistory}>重试</Button></div>
          : !historyData ? <LoadingSkeleton label="正在读取指令历史…" /> : <>
            <label className="agent-instruction-versions">版本<Select aria-label="选择指令版本" value={versionId} onChange={event => { setVersionId(event.target.value); setConfirmVersion(false) }}>
              {historyData.versions.map(item => <option key={item.id} value={item.id}>{item.id === historyData.currentRevision ? '当前版本' : item.savedAt ? new Date(item.savedAt).toLocaleString() : '早期版本'}{item.author ? ` · ${item.author}` : ''}{item.inherited ? ' · 继承' : ''}</option>)}
            </Select></label>
            <div className="agent-instruction-preview" aria-label="所选版本预览" tabIndex={0}><MarkdownPreview value={version?.instructions ?? ''} /></div>
            {confirmVersion && <p className="agent-instruction-warning" role="alert" data-feedback="error">此操作会替换还未保存的指令草稿。</p>}
            <div className="team-actions">
              <Button type="button" variant="outline" size="sm" onClick={closeHistory}>取消</Button>
              <Button type="button" variant="primary" size="sm" disabled={!version || version.id === historyData.currentRevision || pending} onClick={loadVersion}>{confirmVersion ? '替换草稿' : '载入草稿'}</Button>
            </div>
          </>}
      </div>
    </Modal>}
    {confirm && <Modal title={confirm === 'inherit' ? '恢复指令继承' : '载入当前指令'} onClose={() => setConfirm(undefined)}>
      <p>还未保存的指令草稿将被替换。</p>
      <div className="team-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirm(undefined)}>取消</Button>
        <Button type="button" variant="primary" size="sm" onClick={() => { setConfirm(undefined); if (confirm === 'inherit') inherit?.(); else reload() }}>{confirm === 'inherit' ? '恢复继承' : '载入指令'}</Button>
      </div>
    </Modal>}
  </>
}
