import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useRef, useState } from 'react'
import { Box, ChevronRight, Cpu, Ellipsis, Monitor, Plus, Terminal } from './ui-kit/icons'
import { machineRuntimeIcons, machineRuntimeProtocols, maxMachineRuntimeDescription, maxMachineRuntimeName } from '../../shared/machine-runtime-profiles'
import type { MachineRuntimeIcon, MachineRuntimeInput, MachineRuntimeProfile, MachineRuntimeProfileCommand, MachineRuntimeProfileResult, MachineRuntimeProtocol } from '../../shared/machine-runtime-profiles'
import { Modal } from './Modal'
import { Badge } from './ui-kit/Badge'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Textarea } from './ui-kit/Textarea'
import { localRuntime, localRuntimeIds } from './local-runtimes'
import type { LocalRuntimeId } from './local-runtimes'
import { RuntimeBrandIcon } from './RuntimeMachinePicker'
import './machine-runtime-profiles.css'

const icons = { terminal: Terminal, box: Box, monitor: Monitor, chip: Cpu }
const protocolGroups = [
  { options: Object.entries(machineRuntimeProtocols).map(([value, label]) => ({ value, label })) },
]
const statusLabels = { checking: '正在检测', ready: '可用', 'signed-out': '待登录', unavailable: '不可用', unknown: '登录状态待确认' }

function RuntimeEditor({ profile, chooseExecutable, busy, error, onSave, onClose }: {
  profile?: MachineRuntimeProfile
  chooseExecutable?: AssistantApi['chooseMachineRuntimeExecutable']
  busy: boolean
  error: string
  onSave: (input: MachineRuntimeInput) => void
  onClose: () => void
}) {
  const [name, setName] = useState(profile?.name ?? '')
  const [protocol, setProtocol] = useState<MachineRuntimeProtocol | ''>(profile?.protocol ?? '')
  const [command, setCommand] = useState(profile?.command ?? '')
  const [description, setDescription] = useState(profile?.description ?? '')
  const [icon, setIcon] = useState<MachineRuntimeIcon | undefined>(profile?.icon)
  const [picking, setPicking] = useState(false)
  const [pickerError, setPickerError] = useState('')
  const disabled = busy || picking
  const canSave = protocol && name.trim() && command.trim()
  const Icon = icons[icon ?? 'terminal']

  async function browse() {
    if (!chooseExecutable) return
    setPicking(true)
    setPickerError('')
    try { const selected = await chooseExecutable(); if (selected) setCommand(selected) }
    catch { setPickerError('无法打开文件选择器。可以直接填写路径。') }
    finally { setPicking(false) }
  }

  return <Modal title={profile ? '编辑自定义 Runtime' : '添加自定义 Runtime'} className="machine-runtime-dialog" onClose={() => { if (!disabled) onClose() }}>
    <form className="machine-runtime-form" onSubmit={event => {
      event.preventDefault()
      if (!disabled && protocol && canSave) onSave({ name, protocol, command, description, icon })
    }}>
      {!profile && <p className="machine-note">为这台机器创建一个 Runtime 定义。</p>}
      <div className="machine-runtime-icon-field">
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon" aria-label="选择 Runtime 图标" disabled={disabled}><Icon size={18} aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => setIcon(undefined)}><Terminal size={15} />跟随协议</DropdownMenuItem>
            <DropdownMenuSeparator />
            {(Object.entries(machineRuntimeIcons) as [MachineRuntimeIcon, string][]).map(([key, label]) => {
              const Option = icons[key]
              return <DropdownMenuItem key={key} onSelect={() => setIcon(key)}><Option size={15} />{label}</DropdownMenuItem>
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        <div><strong>图标</strong><p className="machine-note">{icon ? machineRuntimeIcons[icon] : '默认使用兼容协议的图标。'}</p></div>
      </div>
      <div className="machine-runtime-field">
        <label htmlFor="machine-runtime-protocol">兼容协议格式</label>
        <Combobox id="machine-runtime-protocol" label="兼容协议格式" value={protocol} onValueChange={value => setProtocol(value as MachineRuntimeProtocol)}
          groups={protocolGroups} placeholder="选择兼容协议" searchPlaceholder="搜索协议和 Runtime…" disabled={disabled || !!profile} />
        <small>保存后固定兼容协议。</small>
      </div>
      <div className="machine-runtime-field"><label htmlFor="machine-runtime-name">显示名称</label>
        <Input id="machine-runtime-name" placeholder="项目 Codex" value={name} onChange={event => setName(event.currentTarget.value)} maxLength={maxMachineRuntimeName} disabled={disabled} />
      </div>
      <div className="machine-runtime-field"><label htmlFor="machine-runtime-command">命令</label>
        <div className="machine-runtime-command">
          <Input id="machine-runtime-command" placeholder="codex 或程序绝对路径" value={command} onChange={event => setCommand(event.currentTarget.value)}
            spellCheck={false} autoComplete="off" aria-describedby="machine-runtime-command-help" disabled={disabled} />
          {chooseExecutable && <Button type="button" variant="outline" size="md" disabled={disabled} onClick={() => void browse()}>浏览</Button>}
        </div>
        <small id="machine-runtime-command-help">填写 Codex 兼容的程序路径。模型、参数和环境变量沿用本机 Codex 设置。</small>
      </div>
      <div className="machine-runtime-field"><label htmlFor="machine-runtime-description">描述</label>
        <Textarea id="machine-runtime-description" placeholder="可选描述" rows={2} value={description} onChange={event => setDescription(event.currentTarget.value)}
          maxLength={maxMachineRuntimeDescription} disabled={disabled} />
      </div>
      {(error || pickerError) && <p className="team-inline-error" role="alert" data-feedback="error">{error || pickerError}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={disabled}>取消</Button>
        <Button type="submit" variant="primary" size="sm" disabled={disabled || !canSave}>{busy ? '正在验证…' : profile ? '保存 Runtime' : '创建 Runtime'}</Button>
      </div>
    </form>
  </Modal>
}

export function MachineRuntimeProfiles({ api, snapshot, openRuntime }: { api: AssistantApi; snapshot: Snapshot; openRuntime: (runtime: LocalRuntimeId) => void }) {
  const [open, setOpen] = useState(false)
  const [editor, setEditor] = useState<{ profile?: MachineRuntimeProfile }>()
  const [remove, setRemove] = useState<MachineRuntimeProfile>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const movingFocus = useRef(false)
  const settings = snapshot.machineRuntimeProfiles
  const profiles = settings?.items ?? []
  if (!api.machineRuntimeProfileCommand) return null

  async function run(command: MachineRuntimeProfileCommand, success: (result: MachineRuntimeProfileResult) => string) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try { setNotice(success(await api.machineRuntimeProfileCommand!(command))) }
    catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '无法完成 Runtime 操作。')
    } finally { setBusy(false) }
  }

  function add() {
    movingFocus.current = true
    setOpen(false)
    setError('')
    setNotice('')
    setEditor({})
  }
  function closeEditor() { setEditor(undefined); setError('') }
  function closeRemove() { setRemove(undefined); setError('') }

  return <section className="machine-runtime-profiles" aria-label="自定义 Runtime">
    {profiles.length > 0 && <div className="team-card machine-runtime-profile-list">
      {profiles.map(profile => {
        const Icon = icons[profile.icon ?? 'terminal']
        const active = settings?.activeId === profile.id
        return <div className="machine-runtime-profile" key={profile.id}>
          <span className="machine-runtime-profile-icon"><Icon size={17} aria-hidden="true" /></span>
          <div className="machine-runtime-profile-copy">
            <div><strong>{profile.name}</strong><Badge>{machineRuntimeProtocols[profile.protocol]}</Badge>{active && <Badge appearance="outline">本机默认</Badge>}</div>
            {profile.description && <small>{profile.description}</small>}
            <code title={profile.command}>{profile.command}</code>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="xs" mode="icon" aria-label={`${profile.name}操作`} disabled={busy}><Ellipsis size={17} /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {active ? <DropdownMenuItem onSelect={() => void run({ type: 'activate', id: null }, () => '已使用内置 Codex。')}>恢复内置 Codex</DropdownMenuItem>
                : <DropdownMenuItem onSelect={() => void run({ type: 'activate', id: profile.id }, () => `已将「${profile.name}」设为本机默认。`)}>设为本机默认</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => void run({ type: 'test', id: profile.id }, ({ status }) =>
                `「${profile.name}」协议验证通过${status?.version ? ` · ${status.version}` : ''}${status ? ` · ${statusLabels[status.state]}` : ''}`)}>测试连接</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { setError(''); setNotice(''); setEditor({ profile }) }}>编辑</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { setError(''); setNotice(''); setRemove(profile) }}>删除</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      })}
    </div>}
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button type="button" variant="outline" size="lg" className="machine-runtime-directory-trigger" disabled={busy}>
        <span>支持更多 Runtime</span>
        <span className="machine-runtime-directory-trigger-meta">
          <span className="machine-runtime-directory-icons" aria-hidden="true">
            {localRuntimeIds.map(id => <RuntimeBrandIcon key={id} id={id} size={15} />)}
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      </Button></PopoverTrigger>
      <PopoverContent className="machine-runtime-directory" align="end" aria-label="支持更多 Runtime" onCloseAutoFocus={event => {
        if (movingFocus.current) { event.preventDefault(); movingFocus.current = false }
      }}>
        <div className="machine-runtime-directory-list">
          {localRuntimeIds.map(id => {
            const { name, label } = localRuntime(snapshot, id)
            return <Button key={id} type="button" variant="ghost" className="machine-runtime-directory-row" aria-label={name} onClick={() => { setOpen(false); openRuntime(id) }}>
              <RuntimeBrandIcon id={id} size={17} /><span>{name}</span><Badge>{id === 'codex' && settings?.activeId ? '本机默认' : label}</Badge>
            </Button>
          })}
        </div>
        <div className="machine-runtime-directory-footer">
          <Button type="button" variant="ghost" className="machine-runtime-directory-row" aria-label="添加自定义 Runtime" onClick={add}>
            <Plus size={16} aria-hidden="true" /><span><strong>添加自定义 Runtime</strong><small>使用兼容程序定义本机 Runtime。</small></span>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
    {!editor && !remove && error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    {notice && <FeedbackNotice message={notice} />}
    {editor && <RuntimeEditor profile={editor.profile} busy={busy} error={error} chooseExecutable={api.chooseMachineRuntimeExecutable}
      onClose={closeEditor} onSave={input => void run({ type: 'save', id: editor.profile?.id, input }, () => {
        closeEditor()
        return editor.profile ? `已更新「${input.name.trim()}」。` : `已创建「${input.name.trim()}」。`
      })} />}
    {remove && <Modal title="删除自定义 Runtime" onClose={() => { if (!busy) closeRemove() }}>
      <p>删除「{remove.name}」的本机配置？{settings?.activeId === remove.id && '本机将恢复使用内置 Codex。'}</p>
      {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={closeRemove}>取消</Button>
        <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => void run({ type: 'remove', id: remove.id }, () => { closeRemove(); return '已删除 Runtime。' })}>删除 Runtime</Button>
      </div>
    </Modal>}
  </section>
}
