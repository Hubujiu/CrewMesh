import { useState } from 'react'
import { Keyboard } from './ui-kit/icons'
import { chordLabel, defaultShortcuts, pressedChord, sameChord, shortcutCommands } from '../../shared/shortcuts'
import type { Chord, CommandShortcuts, SendKey, ShortcutCommand } from '../../shared/shortcuts'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { useUiLanguage } from './ui-language'
import './shortcut-settings.css'

const commands = Object.keys(shortcutCommands) as ShortcutCommand[]
const sendOptions = [{ key: 'enter', label: 'Enter', newline: 'Shift + Enter' }, { key: 'shift-enter', label: 'Shift + Enter', newline: 'Enter' }] as const

export function ShortcutSettingsPage({ sendKey, bindings, setSendKey, setBindings }: {
  sendKey: SendKey; bindings: CommandShortcuts; setSendKey: (key: SendKey) => void; setBindings: (value: CommandShortcuts) => boolean
}) {
  const { t } = useUiLanguage()
  const names: Record<ShortcutCommand, string> = { search: t('命令菜单', 'Command menu'), moveTask: t('将任务移动到空间', 'Move task to space'), find: t('在当前视图查找', 'Find in current view'), copyTaskBranch: t('复制任务 Git 分支名', 'Copy task Git branch name') }
  const descriptions: Record<ShortcutCommand, string> = { search: t('打开全局搜索和应用命令。', 'Open global search and app commands.'), moveTask: t('选择任务和要移动到的空间。', 'Choose a task and destination space.'), find: t('聚焦当前任务列表或视图的搜索框。', 'Focus the search field in the current task list or view.'), copyTaskBranch: t('打开任务详情后，复制按当前分支命名规则生成的名称。', 'Copy the branch name generated for the open task.') }
  const [recording, setRecording] = useState<ShortcutCommand>()
  const [error, setError] = useState('')
  const apple = /Mac/.test(navigator.platform)
  function save(command: ShortcutCommand, value: Chord) {
    const other = commands.find(item => item !== command && sameChord(bindings[item], value))
    if (other) {
      setError(t(`${chordLabel(value, apple)} 已用于「${names[other]}」。`, `${chordLabel(value, apple)} is already used by ${names[other]}.`))
      return
    }
    if (setBindings({ ...bindings, [command]: value })) { setRecording(undefined); setError('') }
    else setError(t('无法保存快捷键。', 'Could not save shortcut.'))
  }

  return <>
    <p className="team-page-description">{t('设置消息发送方式和当前设备的应用快捷键。', 'Choose how to send messages and set shortcuts on this device.')}</p>
    <section className="team-card shortcut-card" aria-labelledby="shortcut-send">
      <h2 id="shortcut-send">{t('发送消息', 'Send messages')}</h2><p className="team-muted">{t('用于会话、任务评论和回复。', 'Used in conversations, task comments, and replies.')}</p>
      <RadioGroup aria-labelledby="shortcut-send" value={sendKey} onValueChange={value => setSendKey(value === 'shift-enter' ? 'shift-enter' : 'enter')}>
        {sendOptions.map(option => <label className="shortcut-send-option" key={option.key}>
          <RadioGroupItem value={option.key} aria-label={t(`${option.label} 发送`, `Send with ${option.label}`)} />
          <span><strong>{t(`${option.label} 发送`, `Send with ${option.label}`)}</strong><small>{t(`${option.newline} 换行`, `${option.newline} for a new line`)}</small></span>
        </label>)}
      </RadioGroup>
    </section>
    <section className="team-card shortcut-card" aria-labelledby="shortcut-commands">
      <h2 id="shortcut-commands">{t('应用命令', 'App commands')}</h2>
      {commands.map(command => <div className="shortcut-command" key={command}>
        <div><strong>{names[command]}</strong><small>{descriptions[command]}</small></div>
        <kbd>{chordLabel(bindings[command], apple)}</kbd>
        <Button className="secondary-button" type="button" aria-label={t(`录制${names[command]}快捷键`, `Record shortcut for ${names[command]}`)} onClick={() => { setError(''); setRecording(command) }}>{t('录制', 'Record')}</Button>
        <Button className="project-text-button" type="button" aria-label={t(`重置${names[command]}快捷键`, `Reset shortcut for ${names[command]}`)} disabled={sameChord(defaultShortcuts[command], bindings[command])} onClick={() => save(command, defaultShortcuts[command])}>{t('重置', 'Reset')}</Button>
      </div>)}
      {error && !recording && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    </section>
    {recording && <Modal title={t(`录制${names[recording]}快捷键`, `Record shortcut for ${names[recording]}`)} className="shortcut-record-dialog" onClose={() => { setRecording(undefined); setError('') }}>
      <div className="shortcut-recorder" data-initial-focus tabIndex={0} onKeyDown={event => {
        if (event.key === 'Escape' || event.key === 'Tab' || ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return
        event.preventDefault()
        event.stopPropagation()
        const value = pressedChord(event.nativeEvent, apple)
        if (value) save(recording, value)
        else setError(t(`请按 ${apple ? '⌘' : 'Ctrl'} 和字母或数字，可组合 Shift 或 Alt。请选择应用可用的快捷键。`, `Press ${apple ? '⌘' : 'Ctrl'} and a letter or number, optionally with Shift or Alt. Choose an available shortcut.`))
      }}><Keyboard aria-hidden="true" size={20} /><strong>{t('按下新组合键', 'Press a new shortcut')}</strong><small>{t(`当前 ${chordLabel(bindings[recording], apple)} · Esc 取消`, `Current: ${chordLabel(bindings[recording], apple)} · Esc to cancel`)}</small></div>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    </Modal>}
  </>
}
