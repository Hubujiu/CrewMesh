import type { AccountView } from '../../shared/workspace'
import type { TaskStatusLocale } from '../../shared/project'
import { defaultShortcuts, readShortcuts } from '../../shared/shortcuts'
import type { CommandShortcuts, SendKey } from '../../shared/shortcuts'
import { readAppearance } from '../../shared/appearance'
import type { Appearance } from '../../shared/appearance'

export interface Preferences {
  start: 'home' | 'chat'
  inboxBadge: boolean
  layout: 'work' | 'chat'
  chatList: 'recent' | 'participants' | 'agents'
  sendKey: SendKey
  shortcuts: CommandShortcuts
  appearance: Appearance
  openAssignedTaskChat: boolean
  openTaskCommandChat: boolean
  taskStatusLanguage: TaskStatusLocale
}

const defaults: Preferences = { start: 'home', inboxBadge: true, layout: 'work', chatList: 'recent', sendKey: 'enter', shortcuts: defaultShortcuts,
  appearance: readAppearance(undefined), openAssignedTaskChat: true, openTaskCommandChat: true, taskStatusLanguage: 'zh-CN' }

export function getPreferences(account: AccountView): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key(account)) ?? 'null')
    if (!value) return defaults
    return {
      start: value.start === 'chat' ? 'chat' : 'home', inboxBadge: value.inboxBadge !== false,
      layout: value.layout === 'chat' ? 'chat' : 'work',
      chatList: value.chatList === 'channels' ? 'participants'
        : value.chatList === 'participants' || value.chatList === 'agents' ? value.chatList : 'recent',
      sendKey: value.sendKey === 'shift-enter' ? 'shift-enter' : 'enter',
      shortcuts: readShortcuts(value.shortcuts),
      appearance: readAppearance(value.appearance),
      openAssignedTaskChat: value.openAssignedTaskChat !== false,
      openTaskCommandChat: value.openTaskCommandChat !== false,
      taskStatusLanguage: value.taskStatusLanguage === 'en' ? 'en' : 'zh-CN',
    }
  } catch {
    return defaults
  }
}

function key(account: AccountView) {
  return `crewmesh:preferences:${account.server ?? 'local'}:${account.current?.id ?? ''}`
}

export function storePreferences(account: AccountView, value: Preferences) {
  localStorage.setItem(key(account), JSON.stringify(value))
}
