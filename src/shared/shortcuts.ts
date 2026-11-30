export type SendKey = 'enter' | 'shift-enter'
export type ShortcutCommand = 'search' | 'moveTask' | 'find' | 'copyTaskBranch'
export type Chord = { key: string; shift: boolean; alt: boolean }
export type CommandShortcuts = Record<ShortcutCommand, Chord>

export const shortcutCommands = {
  search: { name: '命令菜单', description: '打开全局搜索和应用命令。' },
  moveTask: { name: '将任务移动到空间', description: '选择任务和要移动到的空间。' },
  find: { name: '在当前视图查找', description: '聚焦当前任务列表或视图的搜索框。' },
  copyTaskBranch: { name: '复制任务 Git 分支名', description: '打开任务详情后，复制按当前分支命名规则生成的名称。' },
} as const

export const defaultShortcuts: CommandShortcuts = {
  search: { key: 'k', shift: false, alt: false },
  moveTask: { key: 'm', shift: true, alt: false },
  find: { key: 'f', shift: false, alt: false },
  copyTaskBranch: { key: 'b', shift: true, alt: false },
}

export function isChord(value: unknown): value is Chord {
  if (!value || typeof value !== 'object') return false
  const { key, shift, alt } = value as Partial<Chord>
  if (typeof key !== 'string' || !/^[a-z0-9]$/.test(key) || typeof shift !== 'boolean' || typeof alt !== 'boolean') return false
  return !(!alt && !shift && 'aclnqrsvwxz'.includes(key))
}

export function sameChord(left: Chord, right: Chord) { return left.key === right.key && left.shift === right.shift && left.alt === right.alt }

export function readShortcuts(input: unknown): CommandShortcuts {
  if (!input || typeof input !== 'object') return defaultShortcuts
  const values = input as Partial<CommandShortcuts>
  const combined = {
    search: isChord(values.search) ? values.search : defaultShortcuts.search,
    moveTask: isChord(values.moveTask) ? values.moveTask : defaultShortcuts.moveTask,
    find: isChord(values.find) ? values.find : defaultShortcuts.find,
  }
  const chords = Object.values(combined)
  if (chords.some((chord, index) => chords.slice(0, index).some(other => sameChord(chord, other)))) return defaultShortcuts
  const available = (chord: Chord) => !chords.some(existing => sameChord(existing, chord))
  const branchBindings = [defaultShortcuts.copyTaskBranch, { key: 'b', shift: true, alt: true },
    { key: 'b', shift: false, alt: true }, { key: 'g', shift: true, alt: false }]
  const copyTaskBranch = isChord(values.copyTaskBranch) && available(values.copyTaskBranch)
    ? values.copyTaskBranch : branchBindings.find(available)!
  return { ...combined, copyTaskBranch }
}

type KeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing' | 'keyCode' | 'repeat'> & { getModifierState?: KeyboardEvent['getModifierState'] }

export function pressedChord(event: KeyEvent, apple: boolean): Chord | undefined {
  if (event.repeat || event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph') ||
    (apple ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return undefined
  const value = { key: event.key.toLowerCase(), shift: event.shiftKey, alt: event.altKey }
  return isChord(value) ? value : undefined
}

export function chordLabel(chord: Chord, apple: boolean) {
  return [apple ? '⌘' : 'Ctrl', ...(chord.alt ? [apple ? 'Option' : 'Alt'] : []), ...(chord.shift ? ['Shift'] : []), chord.key.toUpperCase()].join(' + ')
}

export function submitsMessage(event: KeyEvent, sendKey: SendKey) {
  return event.key === 'Enter' && !event.repeat && !event.isComposing && event.keyCode !== 229 && !event.ctrlKey && !event.metaKey && !event.altKey && event.shiftKey === (sendKey === 'shift-enter')
}
