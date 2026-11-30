import type { ChainedCommands, Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Code2, Heading1, Heading2, Heading3, List, ListOrdered, ListTodo, Minus, Quote, Table2, Type } from './ui-kit/icons'
import { useCallback, useRef, useState } from 'react'
import { Command, CommandInput, CommandItem, CommandList } from './ui-kit/Command'
import { Popover, PopoverAnchor, PopoverContent } from './ui-kit/Popover'
import { useUiLanguage } from './ui-language'

const blockCommands = [
  { id: 'heading-1', zh: '一级标题', en: 'Heading 1', icon: Heading1, apply: (chain: ChainedCommands) => chain.setHeading({ level: 1 }) },
  { id: 'heading-2', zh: '二级标题', en: 'Heading 2', icon: Heading2, apply: (chain: ChainedCommands) => chain.setHeading({ level: 2 }) },
  { id: 'heading-3', zh: '三级标题', en: 'Heading 3', icon: Heading3, apply: (chain: ChainedCommands) => chain.setHeading({ level: 3 }) },
  { id: 'bullet-list', zh: '无序列表', en: 'Bulleted list', icon: List, apply: (chain: ChainedCommands) => chain.toggleBulletList() },
  { id: 'numbered-list', zh: '有序列表', en: 'Numbered list', icon: ListOrdered, apply: (chain: ChainedCommands) => chain.toggleOrderedList() },
  { id: 'task-list', zh: '任务列表', en: 'Task list', icon: ListTodo, apply: (chain: ChainedCommands) => chain.toggleTaskList() },
  { id: 'quote', zh: '引用', en: 'Quote', icon: Quote, apply: (chain: ChainedCommands) => chain.setBlockquote() },
  { id: 'code-block', zh: '代码块', en: 'Code block', icon: Code2, apply: (chain: ChainedCommands) => chain.setCodeBlock() },
  { id: 'table', zh: '表格', en: 'Table', icon: Table2, apply: (chain: ChainedCommands) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { id: 'divider', zh: '分隔线', en: 'Divider', icon: Minus, apply: (chain: ChainedCommands) => chain.setHorizontalRule() },
] as const
const keepTextId = 'keep-text'

function rankBlock(id: string, query: string, keywords: string[] = []): number {
  if (id === keepTextId) return 0.01
  const needle = query.trim().toLowerCase()
  return [id, ...keywords].some(label => label.toLowerCase().includes(needle)) ? 1 : 0
}

export function MarkdownBlockMenu({ editor, position, document, close }: {
  editor: Editor; position: number; document: ProseMirrorNode; close: () => void
}) {
  const { t } = useUiLanguage()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const trackActiveOption = useCallback((list: HTMLDivElement | null) => {
    const input = inputRef.current
    if (!list || !input) return
    // Cmdk can resolve the selected item before the filtered options reach the DOM.
    const sync = () => {
      const id = list.querySelector('[role="option"][aria-selected="true"]')?.id
      if (id && input.getAttribute('aria-activedescendant') !== id) input.setAttribute('aria-activedescendant', id)
      else if (!id) input.removeAttribute('aria-activedescendant')
    }
    const observer = new MutationObserver(sync)
    observer.observe(list, { subtree: true, childList: true, attributeFilter: ['aria-selected'] })
    observer.observe(input, { attributeFilter: ['aria-activedescendant'] })
    sync()
    return () => observer.disconnect()
  }, [])
  const anchor = useRef({
    contextElement: editor.view.dom,
    getBoundingClientRect: () => {
      const caret = editor.view.coordsAtPos(position)
      return new DOMRect(caret.left, caret.top, caret.right - caret.left, caret.bottom - caret.top)
    },
  })
  const canApply = () => !editor.isDestroyed && editor.state.doc === document

  function keepText(focusEditor: boolean) {
    close()
    if (!canApply()) return
    if (query) editor.view.dispatch(editor.state.tr.insertText(query, position + 1))
    if (focusEditor) editor.commands.focus()
  }

  function insertBlock(apply: (chain: ChainedCommands) => ChainedCommands) {
    close()
    if (!canApply()) return
    const selection = { from: position, to: position + 1 }
    apply(editor.chain().deleteRange(selection).setTextSelection(position)).focus().run()
  }

  const label = t('插入内容', 'Insert block')
  return <Popover open modal={false} onOpenChange={open => { if (!open) keepText(false) }}>
    <PopoverAnchor virtualRef={anchor} />
    <PopoverContent className="markdown-block-menu" aria-label={label} align="start" collisionPadding={12}
      portalContainer={editor.view.dom.closest('dialog') ?? undefined}
      onCloseAutoFocus={event => event.preventDefault()}
      onEscapeKeyDown={event => {
        event.preventDefault()
        if (!event.isComposing) keepText(true)
      }}>
      <Command label={label} filter={rankBlock}>
        <CommandInput ref={inputRef} aria-label={t('搜索可插入内容', 'Find a block')} placeholder={t('搜索标题、列表或表格…', 'Find a block…')}
          value={query} onValueChange={setQuery} maxLength={80} onKeyDownCapture={event => {
            if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.stopPropagation()
          }} />
        <CommandList ref={trackActiveOption} aria-label={t('可插入内容', 'Blocks')}>
          {blockCommands.map(({ id, zh, en, icon: Icon, apply }) => <CommandItem key={id} value={id} keywords={[zh, en]} onSelect={() => insertBlock(apply)}>
            <Icon size={16} aria-hidden="true" />{t(zh, en)}
          </CommandItem>)}
          <CommandItem value={keepTextId} onSelect={() => keepText(true)}><Type size={16} aria-hidden="true" />{t('保留为文本', 'Keep as text')}</CommandItem>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
}
