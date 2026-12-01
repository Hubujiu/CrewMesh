import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { Copy, FolderOpen, HardDrive, RefreshCw } from './ui-kit/icons'
import type { Conversation } from '../../shared/assistant'
import type { ConversationWorkspaceStorage } from '../../shared/conversation-storage'
import type { StorageMigrationPreview } from '../../shared/storage-location'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { formatError, formatStorageBytes, useWorkspaceAction } from './workspace-ui'
import './conversation-storage.css'

export function ConversationStorage({ api, chat, active, close }: {
  api: AssistantApi; chat: Conversation; active: boolean; close: () => void
}) {
  const { id, cwd } = chat
  const [storage, setStorage] = useState<ConversationWorkspaceStorage>()
  const [scanError, setScanError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [preview, setPreview] = useState<StorageMigrationPreview>()
  const [message, setMessage] = useState('')
  const { run, pending, error, clearError } = useWorkspaceAction()
  const cancel = useRef<HTMLButtonElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const wasPreviewing = useRef(false)
  const isPreviewing = !!preview

  useEffect(() => {
    let current = true
    setStorage(undefined)
    setScanError('')
    void api.conversationWorkspaceStorage(id).then(
      value => { if (current) setStorage(value) },
      caught => { if (current) setScanError(formatError(caught)) },
    )
    return () => { current = false }
  }, [api, id, cwd, active, refresh])

  useEffect(() => {
    if (isPreviewing) cancel.current?.focus()
    else if (wasPreviewing.current) choose.current?.focus()
    wasPreviewing.current = isPreviewing
  }, [isPreviewing])

  function closePreview() {
    clearError()
    setPreview(undefined)
  }

  const measurement = storage?.path === cwd ? storage : undefined
  const usage = measurement?.usage
  const scanning = !measurement && !scanError
  return <Modal title="工作目录存储管理" className="conversation-storage-dialog" onClose={() => {
    if (pending) return
    if (preview) closePreview()
    else close()
  }}>
    {preview ? <div className="conversation-storage-content">
      <p>将 {preview.fileCount} 个文件（{formatStorageBytes(preview.bytes)}）复制到新位置。迁移成功后，会话在新目录继续，原目录保留为备份。</p>
      <dl className="conversation-storage-paths">
        <div><dt>当前目录</dt><dd>{preview.source}</dd></div>
        <div><dt>新目录</dt><dd>{preview.destination}</dd></div>
      </dl>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions conversation-storage-actions">
        <Button ref={cancel} type="button" variant="outline" disabled={pending} onClick={closePreview}>返回</Button>
        <Button type="button" variant="primary" disabled={pending || !!error} onClick={() => void run(async () => {
          await api.migrateConversationWorkspace(id, preview.token)
          setPreview(undefined)
          setRefresh(value => value + 1)
          setMessage('迁移完成。下次运行将使用新目录。')
        })}>{pending ? '正在迁移…' : '确认迁移'}</Button>
      </div>
    </div> : <div className="conversation-storage-content">
      <label className="conversation-storage-field">本机路径
        <Input data-initial-focus readOnly value={cwd} title={cwd} onFocus={event => event.currentTarget.select()} />
      </label>
      <div className="conversation-storage-utility">
        <Button type="button" variant="outline" disabled={pending} onClick={() => void run(async () => {
          await api.copyText(cwd)
          setMessage('已复制工作目录路径。')
        })}><Copy size={14} aria-hidden="true" />复制路径</Button>
        <Button type="button" variant="outline" disabled={pending}
          onClick={() => void run(() => api.openConversationWorkspace(id))}><FolderOpen size={15} aria-hidden="true" />打开文件夹</Button>
      </div>
      <section className="conversation-storage-summary" aria-label="目录占用">
        <div className="conversation-storage-size">
          <HardDrive size={17} aria-hidden="true" />
          <div><strong>目录占用</strong>
            <p role="status" aria-live="polite" data-feedback="warning">{usage ? `${usage.incomplete ? '至少 ' : ''}${formatStorageBytes(usage.bytes)} · ${usage.fileCount} 个文件` : scanning ? '正在统计…' : '统计不可用'}</p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setRefresh(value => value + 1)} disabled={pending || scanning}>
          <RefreshCw size={14} aria-hidden="true" />重新统计
        </Button>
      </section>
      {usage?.incomplete && <p className="team-muted" data-feedback="warning">已跳过链接和无法读取的条目，或已达到统计上限。</p>}
      {measurement?.migrationUnavailable && <p className="team-muted">{measurement.migrationUnavailable}</p>}
      {measurement?.previousPath && <dl className="conversation-storage-paths"><div><dt>原目录备份</dt><dd>{measurement.previousPath}</dd></div></dl>}
      {message && <FeedbackNotice message={message} />}
      {(scanError || error) && <p className="team-error" role="alert" data-feedback="error">{error || scanError}</p>}
      <div className="team-actions conversation-storage-actions">
        <Button type="button" variant="outline" disabled={pending} onClick={close}>完成</Button>
        <Button ref={choose} type="button" variant="primary"
          disabled={pending || !measurement || !!measurement.migrationUnavailable || active}
          onClick={() => void run(async () => {
            setMessage('')
            const next = await api.chooseConversationWorkspaceMigration(id)
            if (next) setPreview(next)
          })}>迁移目录…</Button>
      </div>
    </div>}
  </Modal>
}
