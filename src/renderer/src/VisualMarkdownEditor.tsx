import { isWebUrl } from './workspace-ui'
import { useUiLanguage } from './ui-language'
import { Select } from './ui-kit/Select'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { Extension } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import { parseTaskDeepLink, taskReferenceMarker } from '../../shared/task-deep-link'
import { Plugin } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { MarkdownBlockMenu } from './MarkdownBlockMenu'
import './ui-kit/Table.css'

export type TaskReferenceCandidate = { text: string; content: string; requestId: string; original: string }

const extensions = [
  StarterKit.configure({ link: { openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: value => isWebUrl(value) || !!parseTaskDeepLink(value) } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  // ReUI table slots on ProseMirror's own nodes preserve editor selection and serialization.
  TableKit.configure({
    table: { renderWrapper: true, HTMLAttributes: { 'data-slot': 'table' } },
    tableRow: { HTMLAttributes: { 'data-slot': 'table-row' } },
    tableHeader: { HTMLAttributes: { 'data-slot': 'table-head' } },
    tableCell: { HTMLAttributes: { 'data-slot': 'table-cell' } },
  }),
  Markdown,
]

export function VisualMarkdownEditor({ value, onChange, onUnsupported, label, rows, maxLength, placeholder, onCreateSubtask, onCreateTaskReference, blockMenu = false }: {
  value: string; onChange: (value: string) => void; onUnsupported: () => void; label: string; rows: number
  maxLength: number; placeholder?: string; onCreateSubtask?: (text: string) => void; onCreateTaskReference?: (candidate: TaskReferenceCandidate) => void
  blockMenu?: boolean
}) {
  const { t } = useUiLanguage()
  const [tooLong, setTooLong] = useState(false)
  const listSelection = useRef<{ from: number; to: number } | undefined>(undefined)
  const listApplied = useRef(false)
  const [link, setLink] = useState<{ from: number; to: number; url: string }>()
  const [linkError, setLinkError] = useState(false)
  const [referenceError, setReferenceError] = useState('')
  const [blockInsertion, setBlockInsertion] = useState<{ position: number; document: ProseMirrorNode }>()
  const editor = useEditor({
    extensions: [...extensions, Extension.create({
      name: 'crewmeshMarkdownLimit',
      addProseMirrorPlugins() {
        return [new Plugin({
          filterTransaction: transaction => {
            if (!transaction.docChanged || !this.editor.markdown) return true
            const accepted = this.editor.markdown.serialize(transaction.doc.toJSON()).length <= maxLength
            queueMicrotask(() => setTooLong(!accepted))
            return accepted
          },
        })]
      },
    })],
    editorProps: {
      attributes: {
        role: 'textbox', 'aria-label': label, 'aria-multiline': 'true', 'data-placeholder': placeholder ?? '',
        style: `min-height: var(--markdown-editor-min-height, ${rows * 1.55 + 1}em)`,
      },
      handleTextInput: (view, from, to, text) => {
        if (!blockMenu || text !== '/' || from !== to || view.composing) return false
        const before = view.state.doc
        const position = before.resolve(from)
        if (position.depth !== 1 || position.parent.type.name !== 'paragraph' || position.parent.content.size !== 0) return false
        view.dispatch(view.state.tr.insertText(text, from, to))
        if (view.state.doc !== before) setBlockInsertion({ position: from, document: view.state.doc })
        return true
      },
      handleDOMEvents: {
        paste: (view, event) => {
          event.preventDefault()
          const text = event.clipboardData?.getData('text/plain')
          if (text && text.length <= maxLength) view.pasteText(text)
          else if (text) setTooLong(true)
          return true
        },
        drop: (_view, event) => {
          if (event.dataTransfer?.types.includes('Files') || event.dataTransfer?.types.includes('text/html')) {
            event.preventDefault()
            return true
          }
          return false
        },
      },
    },
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? '' : editor.getMarkdown()),
  }, [label, rows, maxLength, placeholder, blockMenu])
  const selection = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor || editor.isDestroyed) return null
      const { from, to } = editor.state.selection
      return {
        text: editor.state.doc.textBetween(from, to, '\n').trim(),
        bold: editor.isActive('bold'),
        italic: editor.isActive('italic'),
        strike: editor.isActive('strike'),
        underline: editor.isActive('underline'),
        bulletList: editor.isActive('bulletList'),
        orderedList: editor.isActive('orderedList'),
        taskList: editor.isActive('taskList'),
        quote: editor.isActive('blockquote'),
        code: editor.isActive('code'),
        href: String(editor.getAttributes('link').href ?? ''),
        heading: [1, 2, 3, 4, 5, 6].find(level => editor.isActive('heading', { level })) ?? 0,
      }
    },
  })

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    const current = editor.isEmpty ? '' : editor.getMarkdown()
    if (current === value) return
    // Do not pass raw HTML from a Markdown source to the editor's HTML parser.
    // Bare underline markers are handled by the dedicated Markdown tokenizer.
    const normalized = value.replace(/\r\n?/g, '\n').trimEnd()
    if (normalized.replace(/<\/?u>/gi, '').includes('<') || normalized.length > maxLength) {
      onUnsupported()
      return
    }
    editor.commands.setContent(normalized, { contentType: 'markdown', emitUpdate: false })
    const serialized = editor.isEmpty ? '' : editor.getMarkdown().trimEnd()
    if (serialized !== normalized) onUnsupported()
  }, [editor, maxLength, value, onUnsupported])

  if (!editor || editor.isDestroyed || !selection) return null
  const preserveSelection = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault()
  const { from, to } = editor.state.selection
  function createReference() {
    if (!editor || !selection?.text || !onCreateTaskReference || !editor.markdown) return
    setReferenceError('')
    const { from, to, $from, $to } = editor.state.selection
    if (from === to || !$from.sameParent($to) || !$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') { setReferenceError(t('请选择同一段中的普通文字。', 'Select plain text within one paragraph.')); return }
    let valid = true
    editor.state.doc.nodesBetween(from, to, node => {
      if (node.isInline && (!node.isText || node.marks.some(mark => mark.type.name === 'link' || mark.type.name === 'code'))) valid = false
    })
    if (!valid) { setReferenceError(t('请选择不含链接、代码或其他对象的文字。', 'Select text without links, code, or other objects.')); return }
    const requestId = crypto.randomUUID()
    const transaction = editor.state.tr.insertText(taskReferenceMarker(requestId), from, to)
    const content = editor.markdown.serialize(transaction.doc.toJSON())
    if (content.length > maxLength) { setTooLong(true); return }
    onCreateTaskReference({ text: selection.text, content, requestId, original: value })
  }
  function openLinkEditor() {
    if (!editor || !selection) return
    if (selection.href && from === to) editor.commands.extendMarkRange('link')
    setLink({ from: editor.state.selection.from, to: editor.state.selection.to, url: selection.href || 'https://' })
    setLinkError(false)
  }
  function applyLink() {
    if (!editor || !link) return
    if (!isWebUrl(link.url) || /[\s()]/.test(link.url)) {
      setLinkError(true)
      return
    }
    editor.chain().focus().setTextSelection({ from: link.from, to: link.to }).setLink({ href: link.url }).run()
    setLink(undefined)
  }
  function cancelLink() {
    if (link) editor.chain().focus().setTextSelection({ from: link.from, to: link.to }).run()
    setLink(undefined)
  }
  const toolbar = [
    { name: t('粗体', 'Bold'), icon: <b>B</b>, active: selection.bold, run: () => editor.chain().focus().toggleBold().run() },
    { name: t('斜体', 'Italic'), icon: <em>I</em>, active: selection.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { name: t('删除线', 'Strikethrough'), icon: <s>S</s>, active: selection.strike, run: () => editor.chain().focus().toggleStrike().run() },
    { name: t('下划线', 'Underline'), icon: <u>U</u>, active: selection.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    { name: t('引用', 'Quote'), icon: '❝', active: selection.quote, run: () => editor.chain().focus().toggleBlockquote().run() },
    { name: t('行内代码', 'Inline code'), icon: '</>', active: selection.code, run: () => editor.chain().focus().toggleCode().run() },
  ]
  return <>
    <div className="markdown-editor-toolbar" role="toolbar" aria-label={t(`${label}格式`, `Format ${label}`)}>
      <Select aria-label={t('段落样式', 'Paragraph style')} value={selection.heading} onChange={event => {
        const level = Number(event.target.value) as 0 | 1 | 2 | 3 | 4 | 5 | 6
        const chain = editor.chain().focus()
        if (level) chain.setHeading({ level }).run()
        else chain.setParagraph().run()
      }}>
        <option value={0}>{t('正文', 'Paragraph')}</option>{[1, 2, 3, 4, 5, 6].map(level => <option key={level} value={level}>{t(`标题 ${level}`, `Heading ${level}`)}</option>)}
      </Select>
      {toolbar.map(button => <Button key={button.name} type="button" onMouseDown={preserveSelection} aria-label={button.name} title={button.name} aria-pressed={button.active} onClick={button.run}>{button.icon}</Button>)}
      <DropdownMenu modal={false} onOpenChange={open => {
        if (open) { const { from, to } = editor.state.selection; listSelection.current = { from, to } }
      }}>
        <DropdownMenuTrigger asChild><Button type="button" aria-label={t('列表格式', 'List format')} aria-pressed={selection.bulletList || selection.orderedList || selection.taskList}>{t('列表', 'List')} ▾</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label={t('列表格式', 'List format')} onCloseAutoFocus={event => {
          if (listApplied.current) { event.preventDefault(); listApplied.current = false }
        }}>
          {([
            [t('无序列表', 'Bulleted list'), selection.bulletList, 'bullet'],
            [t('有序列表', 'Numbered list'), selection.orderedList, 'ordered'],
            [t('任务列表', 'Task list'), selection.taskList, 'task'],
          ] as const).map(([name, active, kind]) => <DropdownMenuItem key={kind} onSelect={() => {
            listApplied.current = true
            const chain = editor.chain().focus()
            if (listSelection.current) chain.setTextSelection(listSelection.current)
            if (kind === 'bullet') chain.toggleBulletList().run()
            else if (kind === 'ordered') chain.toggleOrderedList().run()
            else chain.toggleTaskList().run()
          }}><span aria-hidden="true">{active ? '✓ ' : ''}</span>{name}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button type="button" disabled={!selection.text && !selection.href} onMouseDown={preserveSelection} onClick={openLinkEditor}>{t('链接', 'Link')}</Button>
      <Button type="button" disabled={!selection.text} title={t('清除文字格式', 'Clear formatting')} onMouseDown={preserveSelection} onClick={() => editor.chain().focus().unsetAllMarks().run()}>{t('清除格式', 'Clear formatting')}</Button>
      {onCreateTaskReference && <Button type="button" disabled={!selection.text} onMouseDown={preserveSelection} onClick={createReference}>{t('选中文字创建任务引用', 'Create task reference from selection')}</Button>}
      {onCreateSubtask && <Button type="button" disabled={!selection.text} onMouseDown={preserveSelection} onClick={() => onCreateSubtask(selection.text)}>{t('选中文字创建子任务', 'Create subtask from selection')}</Button>}
    </div>
    {link && <div className="markdown-editor-link" role="group" aria-label={t('编辑链接', 'Edit link')}>
      <label>{t('地址', 'URL')}<Input type="url" value={link.url} maxLength={2048} autoFocus onChange={event => setLink({ ...link, url: event.target.value })}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
          event.preventDefault()
          if (event.key === 'Enter') applyLink()
          else cancelLink()
        }} /></label>
      {linkError && <span role="alert" className="team-error" data-feedback="error">{t('请输入没有空格或括号的 HTTP 或 HTTPS 地址。', 'Enter an HTTP or HTTPS URL without spaces or parentheses.')}</span>}
      <Button type="button" variant="outline" onClick={applyLink}>{t('应用链接', 'Apply link')}</Button>
      {selection.href && <Button type="button" onClick={() => {
        editor.chain().focus().setTextSelection({ from: link.from, to: link.to }).extendMarkRange('link').unsetLink().run()
        setLink(undefined)
      }}>{t('移除链接', 'Remove link')}</Button>}
      <Button type="button" variant="ghost" onClick={cancelLink}>{t('取消', 'Cancel')}</Button>
    </div>}
    {referenceError && <p className="team-muted" role="status">{referenceError}</p>}
    <EditorContent editor={editor} className="markdown markdown-visual-editor" />
    {blockInsertion && editor.state.doc === blockInsertion.document &&
      <MarkdownBlockMenu editor={editor} position={blockInsertion.position} document={blockInsertion.document} close={() => setBlockInsertion(undefined)} />}
    {tooLong && <p className="team-error" role="alert" data-feedback="error">{t(`内容已达 ${maxLength} 字符，未插入额外内容。`, `The ${maxLength}-character limit has been reached. No extra text was inserted.`)}</p>}
  </>
}

