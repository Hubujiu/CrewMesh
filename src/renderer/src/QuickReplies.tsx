import { useUiLanguage } from './ui-language'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, MessageSquareText, Plus, Settings2 } from './ui-kit/icons'
import type { AccountView } from '../../shared/workspace'
import { Modal } from './Modal'

function readPhrases(key: string) {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length <= 8000).slice(0, 20) : []
    } catch { return [] }
}

export function QuickReplies({ account, draft, insert, focusComposer }: {
  account: AccountView; draft: string; insert: (text: string) => void; focusComposer: () => void
}) {
  const { t } = useUiLanguage()
  const key = `crewmesh:quick-replies:${account.server ?? 'local'}:${account.current?.id ?? ''}`
  const [phrases, setPhrases] = useState(() => readPhrases(key))
  const [failure, setFailure] = useState(false)
  const [managing, setManaging] = useState(false)
  const [open, setOpen] = useState(false)
  const [newPhrase, setNewPhrase] = useState<string>()
  const transferFocus = useRef<'manager' | 'composer'>(undefined)
  const trigger = useRef<HTMLButtonElement>(null)
  const dragged = useRef<string | undefined>(undefined)
  const [editing, setEditing] = useState<number | null>(null)
  const [text, setText] = useState('')
  const phrase = draft.trim()

  useEffect(() => {
    const refresh = () => setPhrases(readPhrases(key))
    refresh()
    window.addEventListener(key, refresh)
    return () => window.removeEventListener(key, refresh)
  }, [key])

  function save(next: string[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      window.dispatchEvent(new Event(key))
      setFailure(false)
      return true
    } catch { setFailure(true); return false }
  }

  function saveEditor() {
    const value = text.trim()
    if (!value || value.length > 8000 || phrases.some((item, index) => item === value && index !== editing)) return
    if (editing === -1 && phrases.length >= 20) return
    if (save(editing === -1 ? [...phrases, value] : phrases.map((item, index) => index === editing ? value : item))) { setEditing(null); setText('') }
  }
  function move(index: number, target: number) {
    if (index < 0 || target < 0 || target >= phrases.length || index === target) return
    const next = [...phrases]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    save(next)
  }
  function saveNewPhrase() {
    const value = newPhrase?.trim()
    if (!value || value.length > 8000 || phrases.includes(value) || phrases.length >= 20) return
    if (save([...phrases, value])) setNewPhrase(undefined)
  }
  function changeOpen(value: boolean) {
    setOpen(value)
    if (!value) setNewPhrase(undefined)
  }
  function closeManager() {
    setManaging(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  const content = <div className="product-quick-replies-content">
    {phrases.length ? <ul>{phrases.map(text => <li key={text}>
      <Button type="button" variant="ghost" className="quick-reply-option" title={text} onClick={() => {
        transferFocus.current = 'composer'
        insert(text)
        changeOpen(false)
      }}><span>{text.split('\n')[0]}</span></Button>
    </li>)}</ul> : <p className="team-muted">{t('暂无快捷回复。', 'No quick replies yet.')}</p>}
    {newPhrase === undefined ? <Button type="button" variant="ghost" className="quick-reply-option" disabled={phrases.length >= 20} onClick={() => setNewPhrase('')}><Plus size={14} />{t('新建快捷回复', 'New quick reply')}</Button> :
      <div className="quick-reply-new"><Input autoFocus aria-label={t('新快捷回复内容', 'New quick reply')} placeholder={t('输入内容后按 Enter', 'Type and press Enter')} maxLength={8000} value={newPhrase} onChange={event => setNewPhrase(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); saveNewPhrase() } }} />
        <Button type="button" variant="primary" size="sm" disabled={!newPhrase.trim() || phrases.includes(newPhrase.trim())} onClick={saveNewPhrase}>{t('保存快捷回复', 'Save quick reply')}</Button>
      </div>}
    {phrase && !phrases.includes(phrase) && <Button type="button" variant="ghost" className="quick-reply-option" disabled={phrase.length > 8000 || phrases.length >= 20} onClick={() => save([...phrases, phrase])}>{t('保存当前内容', 'Save current text')}</Button>}
    <div className="quick-reply-manage-entry"><Button type="button" variant="ghost" className="quick-reply-option" onClick={() => {
      transferFocus.current = 'manager'; changeOpen(false); setManaging(true); setEditing(null)
    }}><Settings2 size={14} />{t('管理快捷回复', 'Manage quick replies')}</Button></div>
    {failure && <p className="team-error" role="alert" data-feedback="error">{t('无法保存本机快捷回复。', 'Could not save quick replies on this device.')}</p>}
    </div>
  return <>
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild><Button ref={trigger} type="button" className="icon-button product-quick-replies-compact" aria-label={t('快捷回复', 'Quick replies')} title={t('快捷回复', 'Quick replies')}><MessageSquareText size={16} /></Button></PopoverTrigger>
      <PopoverContent className="product-quick-replies product-quick-replies-popover" align="end" side="top" sideOffset={7} aria-label={t('快捷回复', 'Quick replies')}
        onCloseAutoFocus={event => {
          const destination = transferFocus.current
          transferFocus.current = undefined
          if (!destination) return
          event.preventDefault()
          if (destination === 'composer') focusComposer()
        }}>{content}</PopoverContent>
    </Popover>
    {managing && <Modal title={t('管理快捷回复', 'Manage quick replies')} onClose={closeManager} className="quick-reply-manager">
      <p className="team-muted">{t('快捷回复保存在当前设备和账号。拖动或使用上下移动按钮调整顺序。', 'Quick replies are saved for this account on this device. Drag or use the move buttons to reorder.')}</p>
      <ul className="quick-reply-manager-list">{phrases.map((item, index) => <li key={item} className="quick-reply-manager-row"
        onDragOver={event => { if (dragged.current !== undefined && dragged.current !== item) event.preventDefault() }}
        onDrop={event => {
          if (dragged.current === undefined) return
          event.preventDefault(); move(phrases.indexOf(dragged.current), index); dragged.current = undefined; setEditing(null)
        }}>
        <span className="quick-reply-drag" draggable aria-hidden="true" onDragStart={event => {
          dragged.current = item; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-crewmesh-quick-reply', 'reorder')
        }} onDragEnd={() => { dragged.current = undefined }}><GripVertical size={15} /></span>
        <span className="quick-reply-message">{item}</span>
        <div className="quick-reply-row-actions">
          <Button type="button" variant="ghost" size="sm" mode="icon" disabled={index === 0} onClick={() => { move(index, index - 1); setEditing(null) }} aria-label={t(`上移 ${item.slice(0, 30)}`, `Move up ${item.slice(0, 30)}`)}><ArrowUp size={15} /></Button>
          <Button type="button" variant="ghost" size="sm" mode="icon" disabled={index === phrases.length - 1} onClick={() => { move(index, index + 1); setEditing(null) }} aria-label={t(`下移 ${item.slice(0, 30)}`, `Move down ${item.slice(0, 30)}`)}><ArrowDown size={15} /></Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => { setEditing(index); setText(item) }}>{t('编辑', 'Edit')}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => { save(phrases.filter((_, i) => i !== index)); setEditing(null) }}>{t('删除', 'Delete')}</Button>
        </div>
      </li>)}</ul>
      {editing !== null && <div className="team-form"><label>{editing === -1 ? t('新建快捷回复', 'New quick reply') : t('编辑快捷回复', 'Edit quick reply')}<Textarea autoFocus rows={3} maxLength={8000} value={text} onChange={event => setText(event.target.value)} /></label>
        <div className="team-actions"><Button type="button" className="secondary-button" onClick={() => setEditing(null)}>{t('取消', 'Cancel')}</Button><Button type="button" className="team-primary" disabled={!text.trim() || phrases.some((item, index) => item === text.trim() && index !== editing)} onClick={saveEditor}>{t('保存', 'Save')}</Button></div></div>}
      {failure && <p className="team-error" role="alert" data-feedback="error">{t('无法保存本机快捷回复。', 'Could not save quick replies on this device.')}</p>}
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={phrases.length >= 20} onClick={() => { setEditing(-1); setText('') }}><Plus size={14} />{t('新建', 'New')}</Button><Button type="button" className="team-primary" onClick={closeManager}>{t('完成', 'Done')}</Button></div>
    </Modal>}
  </>
}
