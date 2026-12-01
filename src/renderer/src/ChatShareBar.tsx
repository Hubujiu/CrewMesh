import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { Conversation, Turn } from '../../shared/assistant'
import { extractTurnTrace } from './CodexTurnActivity'
import { Modal } from './Modal'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Check, Copy, Download, Ellipsis, Forward, Image, Link2, Shield } from './ui-kit/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Switch } from './ui-kit/Switch'
import './chat-share.css'

export interface ShareMessageEntry {
  key: string
  turnId: string
  part: 'prompt' | 'reply'
  turn: Turn
  authorName: string
  text: string
}

export function shareEntryKey(turnId: string, part: 'prompt' | 'reply'): string {
  return `${turnId}:${part}`
}

function buildProcessBlocks(turn: Turn, t: (zh: string, en: string) => string): string[] {
  const trace = extractTurnTrace(turn, true)
  const blocks: string[] = []
  for (const line of trace.narration) blocks.push(line)
  for (const thought of trace.reasoning) blocks.push(thought)
  if (trace.tools.length) {
    blocks.push(`${t('工具调用', 'Tool calls')}:\n${trace.tools.map(item => `• ${item}`).join('\n')}`)
  }
  if (trace.changedFiles.length) {
    blocks.push(`${t('文件变更', 'Changed files')}:\n${trace.changedFiles.map(item => `• ${item}`).join('\n')}`)
  }
  return blocks
}

export function formatSharedMessagesText(
  chat: Conversation,
  entries: ShareMessageEntry[],
  includeProcess: boolean,
  t: (zh: string, en: string) => string,
): string {
  const sections = entries.map(entry => {
    if (entry.part === 'prompt') {
      const quoteLine = entry.turn.quote ? `> ${entry.turn.quote.authorName}: ${entry.turn.quote.text.replace(/\s+/g, ' ').trim()}\n\n` : ''
      return `${entry.authorName}\n${quoteLine}${entry.text}`
    }
    const replyQuoteLines = (entry.turn.replyQuotes ?? []).map(q => `> ${q.authorName}: ${q.text.replace(/\s+/g, ' ').trim()}`).join('\n')
    const quotePrefix = replyQuoteLines ? `${replyQuoteLines}\n\n` : ''
    const processBlocks = includeProcess ? buildProcessBlocks(entry.turn, t) : []
    const processText = processBlocks.length
      ? `[${t('Agent 处理与思考过程', 'Agent reasoning & process')}]\n${processBlocks.join('\n\n')}\n\n`
      : ''
    return `${entry.authorName}\n${quotePrefix}${processText}${entry.text}`
  })
  return `${chat.title}\n\n${sections.join('\n\n——\n\n')}`
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const rawParagraph of text.replace(/\r\n/g, '\n').split('\n')) {
    if (!rawParagraph) {
      lines.push('')
      continue
    }
    let current = ''
    for (const char of Array.from(rawParagraph)) {
      const candidate = current + char
      if (ctx.measureText(candidate).width > maxWidth && current) {
        lines.push(current)
        current = char
      } else {
        current = candidate
      }
    }
    if (current) lines.push(current)
  }
  return lines.length ? lines : ['']
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

async function renderShareCardPng(
  chat: Conversation,
  entries: ShareMessageEntry[],
  includeProcess: boolean,
  t: (zh: string, en: string) => string,
): Promise<{ dataUrl: string; blob: Blob }> {
  const width = 760
  const padX = 36
  const contentWidth = width - padX * 2
  const fontFamily = '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  const measureCanvas = document.createElement('canvas')
  const mctx = measureCanvas.getContext('2d')
  if (!mctx) throw new Error(t('无法初始化图片画布。', 'Unable to initialize image canvas.'))

  const bodyFont = `15px ${fontFamily}`
  const smallFont = `13px ${fontFamily}`
  const titleFont = `600 18px ${fontFamily}`
  const metaFont = `600 13px ${fontFamily}`

  type MeasuredBlock = {
    entry: ShareMessageEntry
    textLines: string[]
    bubbleWidth: number
    bubbleHeight: number
    quoteLine?: string
    processLines: string[]
    height: number
  }

  const measured: MeasuredBlock[] = []
  let totalHeight = 84

  for (const entry of entries) {
    if (entry.part === 'prompt') {
      mctx.font = bodyFont
      const maxBubbleInner = Math.min(480, contentWidth - 84)
      const textLines = wrapCanvasText(mctx, entry.text, maxBubbleInner)
      const widest = Math.min(maxBubbleInner, Math.max(40, ...textLines.map(line => mctx.measureText(line).width)))
      const bubbleWidth = widest + 32
      const bubbleHeight = textLines.length * 24 + 20
      const quoteLine = entry.turn.quote ? `${entry.turn.quote.authorName}: ${entry.turn.quote.text.replace(/\s+/g, ' ').trim()}` : undefined
      const height = bubbleHeight + (quoteLine ? 28 : 0) + 22
      measured.push({ entry, textLines, bubbleWidth, bubbleHeight, quoteLine, processLines: [], height })
      totalHeight += height
    } else {
      mctx.font = smallFont
      const processBlocks = includeProcess ? buildProcessBlocks(entry.turn, t) : []
      const processLines = processBlocks.length
        ? wrapCanvasText(mctx, processBlocks.join('\n\n'), contentWidth - 28)
        : []
      mctx.font = bodyFont
      const textLines = wrapCanvasText(mctx, entry.text, contentWidth)
      const replyQuotes = (entry.turn.replyQuotes ?? []).map(q => `${q.authorName}: ${q.text.replace(/\s+/g, ' ').trim()}`)
      const replyQuoteHeight = replyQuotes.length ? replyQuotes.length * 24 + 8 : 0
      const processHeight = processLines.length ? processLines.length * 20 + 26 : 0
      const replyHeight = textLines.length * 25
      const height = 28 + replyQuoteHeight + processHeight + replyHeight + 26
      measured.push({ entry, textLines, bubbleWidth: contentWidth, bubbleHeight: replyHeight, quoteLine: replyQuotes.join('\n') || undefined, processLines, height })
      totalHeight += height
    }
  }

  totalHeight = Math.max(240, Math.min(12000, totalHeight + 56))
  const dpr = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * dpr
  canvas.height = totalHeight * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(t('无法生成分享图片。', 'Unable to generate share image.'))
  ctx.scale(dpr, dpr)

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, totalHeight)

  // Header
  ctx.fillStyle = '#1f2328'
  ctx.font = titleFont
  const headerTitle = [...chat.title].slice(0, 38).join('')
  ctx.fillText(headerTitle, padX, 42)
  ctx.strokeStyle = '#eceef2'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(padX, 62)
  ctx.lineTo(width - padX, 62)
  ctx.stroke()

  let y = 84
  for (const block of measured) {
    const { entry } = block
    if (entry.part === 'prompt') {
      const avatarSize = 32
      const avatarX = width - padX - avatarSize
      const bubbleX = avatarX - 10 - block.bubbleWidth
      // Bubble
      drawRoundedRect(ctx, bubbleX, y, block.bubbleWidth, block.bubbleHeight, 20)
      ctx.fillStyle = '#f2f3f5'
      ctx.fill()
      // Text
      ctx.fillStyle = '#1f2328'
      ctx.font = bodyFont
      block.textLines.forEach((line, idx) => {
        ctx.fillText(line, bubbleX + 16, y + 26 + idx * 24)
      })
      // Avatar
      const avatarY = y + Math.max(0, Math.min(6, (block.bubbleHeight - avatarSize) / 2))
      ctx.beginPath()
      ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
      ctx.fillStyle = '#e7eefc'
      ctx.fill()
      ctx.fillStyle = '#2d57b8'
      ctx.font = '600 13px ' + fontFamily
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText((Array.from(entry.authorName.trim())[0] || 'U').toUpperCase(), avatarX + avatarSize / 2, avatarY + avatarSize / 2 + 0.5)
      ctx.textAlign = 'start'
      ctx.textBaseline = 'alphabetic'

      if (block.quoteLine) {
        ctx.font = smallFont
        ctx.fillStyle = '#8b929e'
        const truncated = [...block.quoteLine].slice(0, 56).join('') + (block.quoteLine.length > 56 ? '…' : '')
        const qWidth = ctx.measureText(truncated).width
        const rightEdge = avatarX - 10
        ctx.fillText(truncated, Math.max(padX, rightEdge - qWidth - 10), y + block.bubbleHeight + 20)
        ctx.fillStyle = '#d0d5dd'
        ctx.fillRect(rightEdge - 2, y + block.bubbleHeight + 9, 2, 13)
      }
      y += block.height
    } else {
      // Agent name
      ctx.fillStyle = '#1f2328'
      ctx.font = metaFont
      ctx.fillText(entry.authorName, padX, y + 14)
      let cursor = y + 28
      if (block.quoteLine) {
        const quoteItems = block.quoteLine.split('\n').filter(Boolean)
        ctx.font = smallFont
        for (const qLine of quoteItems) {
          const truncated = [...qLine].slice(0, 62).join('') + (qLine.length > 62 ? '…' : '')
          ctx.fillStyle = '#d0d5dd'
          ctx.fillRect(padX, cursor + 2, 2, 14)
          ctx.fillStyle = '#6c7380'
          ctx.fillText(truncated, padX + 10, cursor + 14)
          cursor += 24
        }
        cursor += 6
      }
      if (block.processLines.length) {
        const boxHeight = block.processLines.length * 20 + 16
        ctx.fillStyle = '#dcdfe6'
        ctx.fillRect(padX + 4, cursor + 2, 2, boxHeight - 4)
        ctx.fillStyle = '#6c7380'
        ctx.font = smallFont
        block.processLines.forEach((line, idx) => {
          ctx.fillText(line, padX + 18, cursor + 16 + idx * 20)
        })
        cursor += boxHeight + 10
      }
      ctx.fillStyle = '#1f2328'
      ctx.font = bodyFont
      block.textLines.forEach((line, idx) => {
        ctx.fillText(line, padX, cursor + 16 + idx * 25)
      })
      y += block.height
    }
  }

  // Footer watermark
  ctx.strokeStyle = '#eceef2'
  ctx.beginPath()
  ctx.moveTo(padX, totalHeight - 42)
  ctx.lineTo(width - padX, totalHeight - 42)
  ctx.stroke()
  ctx.fillStyle = '#8b929e'
  ctx.font = smallFont
  ctx.fillText('CrewMesh', padX, totalHeight - 18)
  ctx.textAlign = 'end'
  ctx.fillText(new Date().toLocaleDateString(), width - padX, totalHeight - 18)
  ctx.textAlign = 'start'

  const dataUrl = canvas.toDataURL('image/png')
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(result) : reject(new Error(t('图片导出失败。', 'Image export failed.'))), 'image/png')
  })
  return { dataUrl, blob }
}

export function ChatShareBar({
  api,
  snapshot,
  chat,
  entries,
  selectedKeys,
  onToggleAll,
  onCancel,
  onForwardSingle,
}: {
  api: AssistantApi
  snapshot: Snapshot
  chat: Conversation
  entries: ShareMessageEntry[]
  selectedKeys: string[]
  onToggleAll: (checked: boolean) => void
  onCancel: () => void
  onForwardSingle?: (entry: ShareMessageEntry) => void
}) {
  const { t } = useUiLanguage()
  const [visibility, setVisibility] = useState<'link' | 'organization'>('link')
  const [includeProcess, setIncludeProcess] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [imagePreview, setImagePreview] = useState<{ dataUrl: string; blob: Blob }>()
  const [imageCopied, setImageCopied] = useState(false)

  const selectedSet = new Set(selectedKeys)
  const selectedEntries = entries.filter(entry => selectedSet.has(entry.key))
  const allSelected = entries.length > 0 && selectedEntries.length === entries.length
  const someSelected = selectedEntries.length > 0 && !allSelected
  const hasSelection = selectedEntries.length > 0
  const eligibleMembers = (() => {
    if (chat.sharing.archived) return []
    const ids = new Set([chat.sharing.ownerId, ...chat.sharing.participants])
    const space = snapshot.workspace.spaces.find(item => item.id === chat.sharing.spaceId && !item.archived)
    const allowed = chat.sharing.spaceId ? space?.members ?? [] : snapshot.workspace.members
    return allowed.filter(member => ids.has(member.id) && member.id !== snapshot.account.current?.id)
  })()

  function flashStatus(message: string) {
    setError('')
    setStatus(message)
  }

  async function copyShareLink() {
    if (!hasSelection || busy) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const snapshotText = formatSharedMessagesText(chat, selectedEntries, includeProcess, t)
      const turnIds = [...new Set(selectedEntries.map(entry => entry.turnId))]
      const result = await api.workspaceCommand({
        type: 'chat.share',
        id: chat.id,
        turnIds,
        items: selectedEntries.map(entry => ({ turnId: entry.turnId, part: entry.part })),
        visibility,
        includeProcess,
        snapshotText,
      })
      const code = result.code
      if (!code) throw new Error(t('未能生成分享链接。', 'Could not create share link.'))
      const server = snapshot.account.server
      const shareValue = visibility === 'link' && server ? `${server}/share/${code}` : `crewmesh://share/${code}`
      await api.copyText(shareValue)
      flashStatus(visibility === 'link' ? t('已复制分享链接', 'Share link copied') : t('已复制组织分享码', 'Organization share link copied'))
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason))
    } finally {
      setBusy(false)
    }
  }

  async function copyShareText() {
    if (!hasSelection || busy) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const text = formatSharedMessagesText(chat, selectedEntries, includeProcess, t)
      await api.copyText(text)
      flashStatus(t('已复制文本', 'Text copied'))
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason))
    } finally {
      setBusy(false)
    }
  }

  async function openShareImage() {
    if (!hasSelection || busy) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const rendered = await renderShareCardPng(chat, selectedEntries, includeProcess, t)
      setImageCopied(false)
      setImagePreview(rendered)
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason))
    } finally {
      setBusy(false)
    }
  }

  async function copyRenderedImage() {
    if (!imagePreview) return
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error(t('当前环境不支持直接复制图片，请使用保存图片。', 'Clipboard image copy is unavailable; download PNG instead.'))
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': imagePreview.blob })])
      setImageCopied(true)
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason))
    }
  }

  function downloadRenderedImage() {
    if (!imagePreview) return
    const safeName = (chat.title || 'crewmesh-share').replace(/[\\/:*?"<>|]/g, '-').slice(0, 40)
    const link = document.createElement('a')
    link.href = imagePreview.dataUrl
    link.download = `${safeName}.png`
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  return <>
    <div className="chat-share-bar" role="region" aria-label={t('分享所选消息', 'Share selected messages')}>
      <div className="chat-share-bar-main">
        <label className="chat-share-select-all">
          <Checkbox
            checked={allSelected ? true : someSelected ? 'indeterminate' : false}
            onCheckedChange={checked => onToggleAll(checked === true)}
          />
          <span>{t('全选', 'Select all')}</span>
          {hasSelection && <small className="chat-share-count">{t(`已选 ${selectedEntries.length} 条`, `${selectedEntries.length} selected`)}</small>}
        </label>

        <div className="chat-share-actions">
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" mode="icon" className="chat-share-more"
                title={t('分享权限与选项', 'Share permissions & options')}
                aria-label={t('分享权限与选项', 'Share permissions & options')}>
                <Ellipsis size={16} aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" sideOffset={10} className="chat-share-popover">
              <div className="chat-share-popover-section">
                <div className="chat-share-popover-heading">
                  <Shield size={14} aria-hidden="true" />
                  <span>{t('谁可以查看', 'Who can view')}</span>
                </div>
                <Button type="button" variant="ghost" className="chat-share-option"
                  aria-pressed={visibility === 'link'}
                  onClick={() => setVisibility('link')}>
                  <span>{t('获得链接的任何人', 'Anyone with the link')}</span>
                  {visibility === 'link' && <Check size={15} aria-hidden="true" />}
                </Button>
                <Button type="button" variant="ghost" className="chat-share-option"
                  aria-pressed={visibility === 'organization'}
                  onClick={() => setVisibility('organization')}>
                  <span>{t('仅组织成员', 'Organization members only')}</span>
                  {visibility === 'organization' && <Check size={15} aria-hidden="true" />}
                </Button>
              </div>
              <div className="chat-share-popover-divider" />
              <div className="chat-share-popover-toggle">
                <span>{t('显示 Agent 处理&思考过程', 'Show Agent reasoning & process')}</span>
                <Switch
                  checked={includeProcess}
                  aria-label={t('显示 Agent 处理&思考过程', 'Show Agent reasoning & process')}
                  onCheckedChange={checked => setIncludeProcess(checked === true)}
                />
              </div>
              {onForwardSingle && eligibleMembers.length > 0 && selectedEntries.length === 1 && <>
                <div className="chat-share-popover-divider" />
                <Button type="button" variant="ghost" className="chat-share-option"
                  onClick={() => onForwardSingle(selectedEntries[0])}>
                  <span className="chat-share-option-inline"><Forward size={14} aria-hidden="true" />{t('转发给组织成员…', 'Forward to members…')}</span>
                </Button>
              </>}
            </PopoverContent>
          </Popover>

          <Button type="button" className="chat-share-primary" disabled={!hasSelection || busy} onClick={() => void copyShareLink()}>
            <Link2 size={15} aria-hidden="true" />
            <span>{t('复制链接', 'Copy link')}</span>
          </Button>
          <Button type="button" variant="outline" className="chat-share-outline" disabled={!hasSelection || busy} onClick={() => void copyShareText()}>
            <Copy size={15} aria-hidden="true" />
            <span>{t('复制文本', 'Copy text')}</span>
          </Button>
          <Button type="button" variant="outline" className="chat-share-outline" disabled={!hasSelection || busy} onClick={() => void openShareImage()}>
            <Image size={15} aria-hidden="true" />
            <span>{t('分享图片', 'Share image')}</span>
          </Button>
        </div>

        <Button type="button" variant="ghost" className="chat-share-cancel" onClick={onCancel}>
          {t('取消', 'Cancel')}
        </Button>
      </div>
      {(status || error) && <div className="chat-share-feedback">
        {status && <FeedbackNotice message={status} />}
        {error && <span className="team-error" role="alert" data-feedback="error">{error}</span>}
      </div>}
    </div>

    {imagePreview && <Modal title={t('分享图片', 'Share image')} className="team-dialog-wide chat-share-image-modal" onClose={() => setImagePreview(undefined)}>
      <div className="chat-share-image-stage">
        <img src={imagePreview.dataUrl} alt={t('分享图片预览', 'Share image preview')} />
      </div>
      <div className="team-actions">
        <Button type="button" variant="outline" onClick={() => setImagePreview(undefined)}>{t('关闭', 'Close')}</Button>
        <Button type="button" variant="outline" onClick={() => void copyRenderedImage()}>
          {imageCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          <span>{imageCopied ? t('已复制图片', 'Copied') : t('复制图片', 'Copy image')}</span>
        </Button>
        <Button type="button" className="chat-share-primary" onClick={downloadRenderedImage}>
          <Download size={15} aria-hidden="true" />
          <span>{t('保存 PNG', 'Save PNG')}</span>
        </Button>
      </div>
    </Modal>}
  </>
}
