import { useUiLanguage } from './ui-language'
import { Download, Paperclip, X } from './ui-kit/icons'
import type { TaskAttachment } from '../../shared/project'
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle } from './ui-kit/Attachment'
import { Button } from './ui-kit/Button'
import './task-attachments.css'

function attachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
}

export function TaskAttachments({ files, busy, canAdd, add, remove, download, unavailable }: {
  files: TaskAttachment[]; busy: boolean; canAdd: boolean; add?: () => void; remove?: (file: TaskAttachment) => void
  download?: (file: TaskAttachment) => void; unavailable?: boolean
}) {
  const { t } = useUiLanguage()
  return <div className="task-attachments">
    {files.map(file => <Attachment className="task-attachment" key={file.id}>
      <AttachmentMedia><Paperclip size={14} aria-hidden="true" /></AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle title={file.name}>{file.name}</AttachmentTitle>
        <AttachmentDescription>{unavailable ? t('归档后不可下载', 'Unavailable after archiving') : attachmentSize(file.size)}</AttachmentDescription>
      </AttachmentContent>
      {(remove || download) && <AttachmentActions>{download && <AttachmentAction aria-label={t(`下载附件 ${file.name}`, `Download attachment ${file.name}`)} disabled={busy} onClick={() => download(file)}><Download size={14} /></AttachmentAction>}
        {remove && <AttachmentAction aria-label={t(`移除附件 ${file.name}`, `Remove attachment ${file.name}`)} disabled={busy} onClick={() => remove(file)}><X size={14} /></AttachmentAction>}</AttachmentActions>}
    </Attachment>)}
    {add && <Button type="button" variant="outline" size="sm" disabled={busy || !canAdd} onClick={add}><Paperclip size={14} />{t('添加附件', 'Add attachment')}</Button>}
    {busy && <span role="status" className="team-muted" data-feedback="warning">{t('正在处理附件…', 'Processing attachments…')}</span>}
  </div>
}
