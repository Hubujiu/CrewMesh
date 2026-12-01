import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { markdownTableComponents } from './ui-kit/MarkdownTable'
import { lazy, Suspense, useCallback, useRef, useState } from 'react'
import type { Node, PhrasingContent, Root } from 'mdast'
import type { KeyboardEvent, ReactNode } from 'react'
import { parseTaskDeepLink } from '../../shared/task-deep-link'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { TaskReferenceCandidate } from './VisualMarkdownEditor'
import { isWebUrl } from './workspace-ui'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import './MarkdownEditor.css'

const VisualMarkdownEditor = lazy(() => import('./VisualMarkdownEditor').then(module => ({ default: module.VisualMarkdownEditor })))

export function remarkUnderline() {
  return (root: Root) => {
    function visit(node: Node) {
      if (!('children' in node) || !Array.isArray(node.children)) return
      const children = node.children as PhrasingContent[]
      for (let index = 0; index < children.length; index++) {
        const child = children[index]
        visit(child)
        if (child.type !== 'html' || child.value.toLowerCase() !== '<u>') continue
        const end = children.findIndex((item, offset) => offset > index && item.type === 'html' && item.value.toLowerCase() === '</u>')
        if (end === -1 || children.slice(index + 1, end).some(item => item.type === 'html')) continue
        const underline: PhrasingContent = { type: 'emphasis', data: { hName: 'u' }, children: children.slice(index + 1, end) }
        children.splice(index, end - index + 1, underline)
        visit(underline)
      }
    }
    visit(root)
  }
}

export function MarkdownPreview({ value, openLink, taskReference }: { value: string; openLink?: (url: string) => void; taskReference?: (url: string, children: ReactNode) => ReactNode }) {
  return <Markdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm, remarkUnderline]} urlTransform={url => parseTaskDeepLink(url) ? url : defaultUrlTransform(url)} components={{ ...markdownTableComponents,
    a: ({ href, children }) => href && parseTaskDeepLink(href) && taskReference ? <>{taskReference(href, children)}</> : href && openLink && isWebUrl(href)
      ? <Button type="button" className="project-text-button" onClick={() => openLink(href)}>{children}</Button>
      : <span>{children}</span>,
  }}>{value || '暂无内容'}</Markdown>
}


type MarkdownEditorProps = {
  value: string; onChange: (value: string) => void; label: string; rows?: number; maxLength: number; placeholder?: string; onCreateSubtask?: (text: string) => void; onCreateTaskReference?: (candidate: TaskReferenceCandidate) => void
  blockMenu?: boolean
}

export function MarkdownEditor(props: MarkdownEditorProps) {
  const { t } = useUiLanguage()
  const [source, setSource] = useState(false)
  const [unsupported, setUnsupported] = useState(false)
  const showSource = useCallback(() => { setSource(true); setUnsupported(true) }, [])
  return <div className="markdown-editor">
    {source
      ? <MarkdownSourceEditor {...props} />
      : <Suspense fallback={<LoadingSkeleton variant="editor" label={props.label} />}>
        <VisualMarkdownEditor {...props} rows={props.rows ?? 4} onUnsupported={showSource} />
      </Suspense>}
    <div className="markdown-editor-mode">
      <Button type="button" className="project-text-button" onClick={() => { setUnsupported(false); setSource(!source) }}>
        {source ? t('可视化编辑', 'Visual editor') : t('Markdown 源码', 'Markdown source')}
      </Button>
      {unsupported && <span role="status" className="team-muted" data-feedback="warning">{t('已保留需要通过源码编辑的 Markdown 内容。', 'Markdown requiring source editing has been preserved.')}</span>}
    </div>
  </div>
}

function MarkdownSourceEditor({ value, onChange, label, rows = 4, maxLength, placeholder, onCreateSubtask, onCreateTaskReference }: MarkdownEditorProps) {
  const { t } = useUiLanguage()
  const input = useRef<HTMLTextAreaElement>(null)
  const [preview, setPreview] = useState(false)
  const [selection, setSelection] = useState('')
  const [link, setLink] = useState<{ start: number; end: number; text: string; url: string }>()
  const [linkError, setLinkError] = useState('')
  function startLink() {
    const node = input.current
    if (!node) return
    const start = node.selectionStart, end = node.selectionEnd
    const selected = value.slice(start, end)
    const existing = /^\[([^\]]+)\]\((https?:\/\/[^ )]+)\)$/.exec(selected)
    setLink({ start, end, text: existing?.[1] ?? selected, url: existing?.[2] ?? 'https://' })
    setLinkError('')
  }
  function applyLink() {
    if (!link) return
    let url: URL
    try { url = new URL(link.url); if (!['http:', 'https:'].includes(url.protocol)) throw new Error() }
    catch { setLinkError(t('请输入有效的 HTTP 或 HTTPS 地址。', 'Enter a valid HTTP or HTTPS URL.')); return }
    const text = link.text.trim()
    if (!text || /[[\]\r\n]/.test(text) || /[\s()]/.test(link.url)) { setLinkError(t('请输入链接文字，并确保地址不含空格或括号。', 'Enter link text and use a URL without spaces or parentheses.')); return }
    const next = value.slice(0, link.start) + `[${text}](${link.url})` + value.slice(link.end)
    if (next.length > maxLength) { setLinkError(t('内容超过长度限制。', 'This content exceeds the length limit.')); return }
    const start = link.start, end = link.start + text.length + link.url.length + 4
    onChange(next); setLink(undefined)
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(start, end) })
  }
  function cancelLink() {
    const current = link
    setLink(undefined)
    if (current) requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(current.start, current.end) })
  }
  function linkKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    if (event.key === 'Enter') applyLink()
    else cancelLink()
  }
  function insert(before: string, after = '', fallback = t('文本', 'Text')) {
    const node = input.current
    if (!node) return
    const start = node.selectionStart, end = node.selectionEnd
    const selected = value.slice(start, end) || fallback
    const next = value.slice(0, start) + before + selected + after + value.slice(end)
    if (next.length > maxLength) return
    onChange(next)
    requestAnimationFrame(() => { node.focus(); node.setSelectionRange(start + before.length, start + before.length + selected.length) })
  }
  return <>
    <div className="markdown-editor-toolbar" role="toolbar" aria-label={t(`${label}格式`, `Format ${label}`)}>
      <Button type="button" title={t('粗体', 'Bold')} onClick={() => insert('**', '**')}>B</Button>
      <Button type="button" title={t('斜体', 'Italic')} onClick={() => insert('*', '*')}><em>I</em></Button>
      <Button type="button" title={t('删除线', 'Strikethrough')} onClick={() => insert('~~', '~~')}>S̶</Button>
      <Button type="button" title={t('标题', 'Heading')} onClick={() => insert('## ', '', t('标题', 'Heading'))}>H</Button>
      <Button type="button" title={t('无序列表', 'Bulleted list')} onClick={() => insert('- ', '', t('列表项', 'List item'))}>• {t('列表', 'List')}</Button>
      <Button type="button" title={t('有序列表', 'Numbered list')} onClick={() => insert('1. ', '', t('列表项', 'List item'))}>1. {t('列表', 'List')}</Button>
      <Button type="button" title={t('任务列表', 'Task list')} onClick={() => insert('- [ ] ', '', t('待办事项', 'To-do'))}>☐</Button>
      <Button type="button" title={t('引用', 'Quote')} onClick={() => insert('> ', '', t('引用', 'Quote'))}>❝</Button>
      <Button type="button" title={t('代码', 'Code')} onClick={() => insert('`', '`', t('代码', 'Code'))}>{'</>'}</Button>
      <Button type="button" title={t('链接', 'Link')} onClick={startLink}>{t('链接', 'Link')}</Button>
      {onCreateSubtask && <Button type="button" disabled={!selection.trim()} onMouseDown={event => event.preventDefault()} onClick={() => onCreateSubtask(selection)}>{t('选中文字创建子任务', 'Create subtask from selection')}</Button>}
      <Button type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? t('编辑', 'Edit') : t('预览', 'Preview')}</Button>
    </div>
    {onCreateTaskReference && <p className="team-muted">{t('创建任务引用请切换到可视化编辑，并选择同一段中的文字。', 'To create a task reference, switch to the visual editor and select text within one paragraph.')}</p>}
    {link && <div className="markdown-editor-link" role="group" aria-label={t('编辑链接', 'Edit link')}>
      <label>{t('文字', 'Text')}<Input value={link.text} maxLength={500} onChange={event => setLink({ ...link, text: event.target.value })} onKeyDown={linkKeyDown} /></label>
      <label>{t('地址', 'URL')}<Input type="url" value={link.url} maxLength={2048} autoFocus onChange={event => setLink({ ...link, url: event.target.value })} onKeyDown={linkKeyDown} /></label>
      {linkError && <span role="alert" className="team-error" data-feedback="error">{linkError}</span>}
      <Button type="button" variant="outline" onClick={applyLink}>{t('应用链接', 'Apply link')}</Button><Button type="button" variant="ghost" onClick={cancelLink}>{t('取消', 'Cancel')}</Button>
    </div>}
    {preview ? <div className="markdown markdown-editor-preview" aria-label={t(`${label}预览`, `Preview ${label}`)}><MarkdownPreview value={value} /></div> :
      <Textarea ref={input} aria-label={label} rows={rows} value={value} maxLength={maxLength} placeholder={placeholder} onSelect={event => setSelection(event.currentTarget.value.slice(event.currentTarget.selectionStart, event.currentTarget.selectionEnd))} onChange={event => onChange(event.target.value)} />}
  </>
}

