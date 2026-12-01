import { useRef, useState } from 'react'
import {
  Archive, Beaker, BookMarked, Box, Bug, CalendarDays, Check, CircleAlert, ClipboardList, FileText, Flag, Folder, GitPullRequest, Layers3,
  Lightbulb, ListTodo, Lock, MessageSquare, Palette, Rocket, Search, Settings, Shield, Star, Target, Terminal, Timer, TriangleAlert,
  Upload, Users, Workflow, Wrench, Zap,
} from './ui-kit/icons'
import type { CSSProperties } from 'react'
import { taskTypeColors, taskTypeIcons } from '../../shared/project'
import type { TaskTypeColor, TaskTypeIcon } from '../../shared/project'
import { taskTypeEmojis, taskTypeImageLimit, taskTypeImagePrefix, taskTypeImageSize, taskTypeSwatch } from '../../shared/task-type-appearance'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import './task-type-appearance.css'

const icons = {
  box: [Box, '方块'], check: [Check, '勾选'], bug: [Bug, '缺陷'], bookmark: [BookMarked, '书签'], star: [Star, '星标'],
  flag: [Flag, '标记'], lightbulb: [Lightbulb, '创意'], rocket: [Rocket, '发布'], project: [ClipboardList, '需求'], issue: [CircleAlert, '问题'],
  task: [ListTodo, '待办'], document: [FileText, '文档'], folder: [Folder, '文件夹'], terminal: [Terminal, '终端'], merge: [GitPullRequest, '合并'],
  test: [Beaker, '测试'], calendar: [CalendarDays, '日历'], time: [Timer, '时间'], people: [Users, '成员'], chat: [MessageSquare, '对话'],
  shield: [Shield, '安全'], lock: [Lock, '私密'], settings: [Settings, '设置'], wrench: [Wrench, '工具'], layers: [Layers3, '层级'],
  target: [Target, '目标'], bolt: [Zap, '闪电'], archive: [Archive, '归档'], palette: [Palette, '设计'], workflow: [Workflow, '工作流'],
  warning: [TriangleAlert, '警告'], research: [Search, '调查'],
} as const

type Appearance = { id?: string; icon?: TaskTypeIcon; color?: TaskTypeColor; emoji?: string | null; image?: string | null }
type Selection = { icon: TaskTypeIcon; color: TaskTypeColor; emoji: string | null; image: string | null }
const defaults: Record<string, { icon: TaskTypeIcon; color: TaskTypeColor }> = {
  task: { icon: 'check', color: 'blue' }, feature: { icon: 'flag', color: 'teal' },
  bug: { icon: 'bug', color: 'red' }, story: { icon: 'bookmark', color: 'purple' },
}

export function taskTypeIconDefaults(id?: string) {
  return id && Object.hasOwn(defaults, id) ? defaults[id] : { icon: 'box' as const, color: 'blue' as const }
}

export function TaskTypeIconMark({ id, icon, color, emoji, image, compact }: Appearance & { compact?: boolean }) {
  const fallback = taskTypeIconDefaults(id)
  const Icon = icons[icon ?? fallback.icon]?.[0] ?? Box
  const tone = taskTypeSwatch[color ?? fallback.color]?.color ?? taskTypeSwatch.blue.color
  return <span className="task-type-icon-mark" data-compact={compact || undefined} style={{ '--task-type-tone': tone } as CSSProperties} aria-hidden="true">
    {image?.startsWith(taskTypeImagePrefix) ? <img src={image} alt="" /> : emoji || <Icon size={16} />}
  </span>
}

async function makeIcon(file: File) {
  if (file.size > 2 * 1024 * 1024) throw new Error('请选择不超过 2 MB 的 PNG 图片。')
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452) throw new Error('请选择有效的 PNG 图片。')
  const width = header.getUint32(16), height = header.getUint32(20)
  if (!width || !height || width > 4096 || height > 4096) throw new Error('图标宽度和高度均须在 4096 像素以内。')
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = taskTypeImageSize
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法处理此图片。')
    const scale = taskTypeImageSize / Math.max(bitmap.width, bitmap.height)
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale))
    context.drawImage(bitmap, Math.floor((taskTypeImageSize - w) / 2), Math.floor((taskTypeImageSize - h) / 2), w, h)
    const url = canvas.toDataURL('image/png')
    if (url.length > taskTypeImagePrefix.length + Math.ceil(taskTypeImageLimit / 3) * 4) throw new Error('处理后的 PNG 图标过大。')
    return url
  } finally { bitmap.close() }
}

export function TaskTypeIconPicker({ icon = 'box', color = 'blue', emoji, image, disabled, enhanced, onChange }: Appearance & {
  disabled?: boolean; enhanced?: boolean; onChange: (value: Selection) => void
}) {
  const [mode, setMode] = useState<'icons' | 'emoji' | 'upload'>('icons')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const normalized = query.trim().toLowerCase()
  const choices = (enhanced ? taskTypeIcons : taskTypeIcons.slice(0, 8)).filter(key => `${icons[key][1]} ${key}`.includes(normalized))
  const colors = enhanced ? taskTypeColors : taskTypeColors.slice(0, 6)
  const emojis = taskTypeEmojis.filter(([symbol, name]) => (symbol + name).includes(normalized))
  const select = (patch: Partial<Selection>) => onChange({ icon, color, emoji: emoji ?? null, image: image ?? null, ...patch })

  return <Popover onOpenChange={open => { if (open) { setMode(image ? 'upload' : emoji ? 'emoji' : 'icons'); setQuery(''); setError('') } }}>
    <PopoverTrigger asChild><Button type="button" variant="outline" size="icon" className="task-type-icon-trigger" aria-label="选择任务类型图标" disabled={disabled}>
      <TaskTypeIconMark icon={icon} color={color} emoji={emoji} image={image} />
    </Button></PopoverTrigger>
    <PopoverContent align="start" className="task-type-icons" aria-label="任务类型图标选择器">
      {enhanced && <div className="task-type-icon-tabs" aria-label="图标来源">
        {([['icons','图标'], ['emoji','表情'], ['upload','上传']] as const).map(([id, label]) => <Button type="button" size="sm" variant="ghost" key={id}
          aria-pressed={mode === id} onClick={() => { setMode(id); setQuery(''); setError('') }}>{label}</Button>)}
      </div>}
      <div className="task-type-swatches" role="group" aria-label="背景颜色">{colors.map(key => <Button key={key} type="button" variant="ghost" size="icon"
        aria-label={taskTypeSwatch[key].name} title={taskTypeSwatch[key].name} aria-pressed={key === color} onClick={() => select({ color: key })}>
        <span style={{ background: taskTypeSwatch[key].color }}>{key === color && <Check size={12} aria-hidden="true" />}</span>
      </Button>)}</div>
      {mode === 'upload' && enhanced ? <div className="task-type-upload">
        <Input ref={file} type="file" accept="image/png,.png" hidden onChange={event => {
          const selected = event.target.files?.[0]; event.target.value = ''
          if (selected) { setLoading(true); setError(''); void makeIcon(selected).then(image => select({ image, emoji: null })).catch(reason => setError(reason instanceof Error ? reason.message : '无法处理此图标。')).finally(() => setLoading(false)) }
        }} />
        <Button type="button" size="sm" variant="outline" onClick={() => file.current?.click()} disabled={loading}><Upload size={14} />{image ? '更换 PNG 图标' : '选择 PNG 图标'}</Button>
        {image && <Button type="button" size="sm" variant="ghost" onClick={() => select({ image: null })}>移除图片</Button>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      </div> : <>
        <Input type="search" variant="sm" aria-label={mode === 'emoji' ? '搜索表情' : '搜索图标'} placeholder={mode === 'emoji' ? '搜索表情' : '搜索图标'} value={query} onChange={event => setQuery(event.target.value)} />
        <div className="task-type-icon-grid" role="group" aria-label={mode === 'emoji' ? '可用表情' : '可用图标'}>
          {mode === 'emoji' ? emojis.map(([value, name]) => <Button type="button" variant="ghost" size="icon" key={value} aria-label={name} title={name}
            aria-pressed={emoji === value} onClick={() => select({ emoji: value, image: null })}>{value}</Button>) : choices.map(key => {
            const [Icon, name] = icons[key]
            return <Button type="button" variant="ghost" size="icon" key={key} aria-label={name} title={name} aria-pressed={icon === key && !emoji && !image}
              onClick={() => select({ icon: key, emoji: null, image: null })}><Icon size={17} /></Button>
          })}
        </div>
        {!(mode === 'emoji' ? emojis.length : choices.length) && <p className="team-muted" role="status">没有匹配项。</p>}
      </>}
    </PopoverContent>
  </Popover>
}
