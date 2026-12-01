import { useEffect, useState } from 'react'
import type { AccountView } from '../../shared/workspace'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import './task-quick-commands.css'

export type TaskQuickCommand = { id: string; name: string; prompt: string }
const limit = 20

function readCommands(key: string): TaskQuickCommand[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(value)) return []
    const ids = new Set<string>()
    return value.filter((item): item is TaskQuickCommand => {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || ids.has(item.id) ||
          typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 ||
          typeof item.prompt !== 'string' || !item.prompt.trim() || item.prompt.length > 8000) return false
      ids.add(item.id)
      return true
    }).slice(0, limit)
  } catch { return [] }
}

export function useTaskQuickCommands(account: AccountView) {
  const key = `crewmesh:task-quick-commands:${account.server ?? 'local'}:${account.current?.id ?? ''}`
  const [commands, setCommands] = useState<TaskQuickCommand[]>(() => readCommands(key))
  useEffect(() => {
    const refresh = () => setCommands(readCommands(key))
    const onStorage = (event: StorageEvent) => { if (event.key === key) refresh() }
    refresh()
    window.addEventListener(key, refresh)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(key, refresh); window.removeEventListener('storage', onStorage) }
  }, [key])
  function save(next: TaskQuickCommand[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      window.dispatchEvent(new Event(key))
      return true
    } catch { return false }
  }
  return { commands, save }
}

export function TaskQuickCommandsDialog({ commands, save, close }: {
  commands: TaskQuickCommand[]; save: (next: TaskQuickCommand[]) => boolean; close: () => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [failure, setFailure] = useState(false)
  const isNew = editing === 'new'
  function begin(command?: TaskQuickCommand) {
    setEditing(command?.id ?? 'new')
    setName(command?.name ?? '')
    setPrompt(command?.prompt ?? '')
    setFailure(false)
  }
  function persist(next: TaskQuickCommand[]) {
    const success = save(next)
    setFailure(!success)
    return success
  }
  function saveEditor() {
    const cleanName = name.trim(), cleanPrompt = prompt.trim()
    if (!cleanName || !cleanPrompt || (isNew && commands.length >= limit)) return
    const command = { id: isNew ? crypto.randomUUID() : editing!, name: cleanName, prompt: cleanPrompt }
    if (persist(isNew ? [...commands, command] : commands.map(item => item.id === editing ? command : item))) setEditing(null)
  }
  return <Modal title="管理快捷指令" onClose={close} className="task-quick-commands-dialog">
    <p className="team-muted">快捷指令保存在当前设备和账号。使用任务指派的 Agent 或小队执行；无此类处理人时使用本机 Codex。</p>
    {commands.length ? <ul className="task-quick-commands-list">{commands.map(command => <li key={command.id}>
      <div className="task-quick-commands-description"><strong>{command.name}</strong><span>{command.prompt}</span></div>
      <Button type="button" className="secondary-button" aria-label={`编辑 ${command.name}`} onClick={() => begin(command)}>编辑</Button>
      <Button type="button" className="secondary-button" aria-label={`删除 ${command.name}`} onClick={() => { if (persist(commands.filter(item => item.id !== command.id)) && editing === command.id) setEditing(null) }}>删除</Button>
    </li>)}</ul> : <p className="team-muted">还没有快捷指令。</p>}
    {editing !== null && <div className="team-form task-quick-commands-editor">
      <label>名称<Input maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>执行指令<Textarea rows={5} maxLength={8000} value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
      <div className="team-actions"><Button type="button" className="secondary-button" onClick={() => setEditing(null)}>取消</Button><Button type="button" className="team-primary" disabled={!name.trim() || !prompt.trim()} onClick={saveEditor}>保存</Button></div>
    </div>}
    {failure && <p className="team-error" role="alert" data-feedback="error">无法保存本机快捷指令。</p>}
    <div className="team-actions"><Button type="button" className="secondary-button" disabled={commands.length >= limit} onClick={() => begin()}>新建指令</Button><Button type="button" className="team-primary" onClick={close}>完成</Button></div>
  </Modal>
}
