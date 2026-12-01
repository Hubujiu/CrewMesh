import { useEffect, useRef, useState } from 'react'
import type { AgentIdentity, AgentIdentityChange } from '../../shared/assistant'
import { profileAvatarSize } from '../../shared/profile-avatar'
import { AgentIcon } from './AgentIdentity'
import { encodeProfileAvatar, readProfileImage } from './profile-image'
import { Button } from './ui-kit/Button'
import { Dialog, DialogTitle } from './ui-kit/Dialog'
import { Input } from './ui-kit/Input'
import { Upload } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'
import { formatError } from './workspace-ui'

export function AgentIdentityEditor({ agent, roleTitle, subtitle, nameLimit, save }: {
  agent: AgentIdentity; roleTitle?: string; subtitle: string; nameLimit: number
  save?: (change: AgentIdentityChange) => Promise<void>
}) {
  const { t } = useUiLanguage()
  const [draft, setDraft] = useState<string>()
  const [namePending, setNamePending] = useState(false)
  const [nameError, setNameError] = useState('')
  const [image, setImage] = useState<File>()
  const picker = useRef<HTMLInputElement>(null)
  const cancelName = useRef(false)
  const avatarLabel = t('上传头像', 'Upload avatar')

  async function finishName() {
    const name = draft?.trim()
    const cancelled = cancelName.current
    cancelName.current = false
    if (cancelled || !name || name === agent.name || !save) {
      if (!namePending) setDraft(undefined)
      return
    }
    if (namePending) return
    setNamePending(true)
    try { await save({ name }) }
    catch (error) { setNameError(formatError(error)) }
    finally { setDraft(undefined); setNamePending(false) }
  }

  return <>
    <div className="agent-editor-identity-row">
      {save ? <>
        <Button type="button" className="agent-avatar-upload" aria-label={avatarLabel} title={avatarLabel} onClick={() => picker.current?.click()}>
          <AgentIcon agent={agent} size={26} />
          <span className="agent-avatar-upload-overlay" aria-hidden="true"><Upload size={20} /></span>
        </Button>
        <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) setImage(file)
        }} />
      </> : <AgentIcon agent={agent} size={26} />}
      <div>
        <h2>{save ? <Input className="agent-inline-name" value={draft ?? agent.name} maxLength={nameLimit}
          aria-label={t('Agent 名称', 'Agent name')} readOnly={namePending}
          onChange={event => { setNameError(''); setDraft(event.currentTarget.value) }}
          onBlur={() => void finishName()}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
            event.preventDefault()
            event.stopPropagation()
            cancelName.current = event.key === 'Escape'
            event.currentTarget.blur()
          }} /> : agent.name}{roleTitle && <span className="agent-role-title"> · {roleTitle}</span>}</h2>
        <p className="agent-editor-identity-sub">{subtitle}</p>
      </div>
    </div>
    {nameError && <p className="agent-editor-inline-error" role="alert" data-feedback="error">{nameError}</p>}
    {image && save && <AgentAvatarCrop file={image} close={() => setImage(undefined)} save={avatarImage => save({ avatarImage })} />}
  </>
}

const cropSize = 288
type Crop = { x: number; y: number; zoom: number }
const initialCrop: Crop = { x: 0, y: 0, zoom: 1 }

function cropGeometry(image: ImageBitmap, crop: Crop) {
  const scale = cropSize / Math.min(image.width, image.height) * crop.zoom
  const width = image.width * scale
  const height = image.height * scale
  const maxX = (width - cropSize) / 2
  const maxY = (height - cropSize) / 2
  return { width, height, x: Math.max(-maxX, Math.min(crop.x, maxX)), y: Math.max(-maxY, Math.min(crop.y, maxY)) }
}

function drawCrop(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop, circular = false) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法处理此图片。')
  const { width, height, x, y } = cropGeometry(image, crop)
  const size = canvas.width
  const ratio = size / cropSize
  context.clearRect(0, 0, size, size)
  context.save()
  if (circular) {
    context.beginPath()
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    context.clip()
  }
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (cropSize / 2 + x - width / 2) * ratio, (cropSize / 2 + y - height / 2) * ratio,
    width * ratio, height * ratio)
  context.restore()
}

function AgentAvatarCrop({ file, close, save }: { file: File; close: () => void; save: (image: string) => Promise<void> }) {
  const { t } = useUiLanguage()
  const [bitmap, setBitmap] = useState<ImageBitmap>()
  const [crop, setCrop] = useState(initialCrop)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const preview = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; crop: Crop }>(null)
  const title = t('裁剪头像', 'Crop avatar')

  useEffect(() => {
    let disposed = false
    let decoded: ImageBitmap | undefined
    void readProfileImage(file).then(image => {
      if (disposed) { image.close(); return }
      decoded = image
      setBitmap(image)
    }).catch(error => { if (!disposed) setError(formatError(error)) })
    return () => { disposed = true; decoded?.close() }
  }, [file])

  useEffect(() => {
    if (bitmap && preview.current) drawCrop(preview.current, bitmap, crop)
  }, [bitmap, crop])

  function updateCrop(next: Crop) {
    if (!bitmap || pending) return
    const { x, y } = cropGeometry(bitmap, next)
    setCrop({ x, y, zoom: next.zoom })
  }

  async function confirm() {
    if (!bitmap || pending) return
    setPending(true)
    setError('')
    try {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = profileAvatarSize
      drawCrop(canvas, bitmap, crop, true)
      await save(encodeProfileAvatar(canvas))
      close()
    } catch (error) { setError(formatError(error)) }
    finally { setPending(false) }
  }

  return <Dialog className="modal agent-avatar-crop" title={title} onClose={() => { if (!pending) close() }}>
    <div className="modal-heading"><DialogTitle>{title}</DialogTitle></div>
    <canvas ref={preview} className="agent-avatar-crop-preview" width={cropSize} height={cropSize} tabIndex={0}
      aria-label={t('头像预览，拖动图片或用方向键移动', 'Avatar preview. Drag or use the arrow keys to move the image.')}
      onPointerDown={event => {
        if (!bitmap || pending || event.button !== 0 || drag.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, crop }
      }}
      onPointerMove={event => {
        const start = drag.current
        if (!start || start.id !== event.pointerId) return
        const ratio = cropSize / event.currentTarget.getBoundingClientRect().width
        updateCrop({ ...start.crop, x: start.crop.x + (event.clientX - start.x) * ratio, y: start.crop.y + (event.clientY - start.y) * ratio })
      }}
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null }}
      onKeyDown={event => {
        const dx = event.key === 'ArrowLeft' ? -8 : event.key === 'ArrowRight' ? 8 : 0
        const dy = event.key === 'ArrowUp' ? -8 : event.key === 'ArrowDown' ? 8 : 0
        if (!dx && !dy) return
        event.preventDefault()
        updateCrop({ ...crop, x: crop.x + dx, y: crop.y + dy })
      }} />
    <label className="agent-avatar-crop-zoom">{t('缩放', 'Zoom')}
      <Input type="range" min={1} max={5} step={0.01} value={crop.zoom} disabled={!bitmap || pending}
        onChange={event => updateCrop({ ...crop, zoom: event.currentTarget.valueAsNumber })} />
    </label>
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    <div className="team-actions agent-dialog-actions">
      <Button type="button" variant="outline" onClick={close} disabled={pending}>{t('取消', 'Cancel')}</Button>
      <Button type="button" variant="primary" onClick={() => void confirm()} disabled={!bitmap || pending}>{t('保存头像', 'Save avatar')}</Button>
    </div>
  </Dialog>
}
