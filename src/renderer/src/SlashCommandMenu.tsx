import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  BookOpen,
  Bot,
  Briefcase,
  ClipboardList,
  Command,
  Copy,
  Cpu,
  Download,
  Folder,
  FolderKanban,
  Hash,
  Link2,
  ListTodo,
  MessageSquare,
  MessageSquarePlus,
  MessageSquareText,
  Minimize2,
  Monitor,
  Plug,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  UserPlus,
  UsersRound,
  X,
  Zap,
} from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { useUiLanguage } from './ui-language'
import type {
  SlashCommandGroup,
  SlashCommandIcon,
  SlashCommandItem,
  SlashCommandOrigin,
  SlashCommandSection,
} from '../../shared/slash-commands'
import { POPUP_SPRING_DURATION, SHARED_MORPH_EASING, prefersReducedMotion } from './popup-motion'
import './slash-command-menu.css'

const iconMap: Record<SlashCommandIcon, typeof Command> = {
  task: ListTodo,
  agent: Bot,
  space: Briefcase,
  crew: UsersRound,
  epic: FolderKanban,
  doc: BookOpen,
  invite: UserPlus,
  dm: MessageSquare,
  channel: Hash,
  clear: MessageSquarePlus,
  compact: Minimize2,
  'bind-task': Link2,
  'to-task': ListTodo,
  'task-draft': ClipboardList,
  export: Download,
  share: Share2,
  copy: Copy,
  model: SlidersHorizontal,
  runtime: Monitor,
  permissions: Shield,
  cwd: Folder,
  settings: Settings,
  search: Search,
  reply: MessageSquareText,
  skill: Sparkles,
  mcp: Plug,
  harness: Cpu,
  command: SquareTerminal,
}

export function SlashCommandIconGlyph({ icon, size = 14 }: { icon: SlashCommandIcon; size?: number }) {
  const Icon = iconMap[icon] ?? Command
  return <Icon size={size} aria-hidden="true" />
}

export function readRecentSlashIds(key: string): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string').slice(0, 6) : []
  } catch {
    return []
  }
}

export function recordRecentSlashId(key: string, id: string): string[] {
  const next = [id, ...readRecentSlashIds(key).filter(item => item !== id)].slice(0, 6)
  try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* ignore storage quota errors */ }
  return next
}

export function SlashCommandChip({
  command,
  mcpArgs,
  missingArg,
  onMcpArgChange,
  onSubmit,
  onClear,
}: {
  command: SlashCommandItem
  mcpArgs?: Record<string, string>
  missingArg?: string
  onMcpArgChange?: (name: string, value: string) => void
  onSubmit?: () => void
  onClear: () => void
}) {
  const { t } = useUiLanguage()
  const mcpArguments = command.execution.kind === 'mcp-prompt' ? (command.execution.arguments ?? []) : []
  return (
    <div className="composer-slash-chip-wrap" role="note" aria-label={t('已选斜杠指令', 'Selected slash command')}>
      <div className="composer-slash-chip-bar">
        <span className="composer-slash-chip" data-origin={command.origin}>
          <SlashCommandIconGlyph icon={command.icon} size={13} />
          <code>/{command.name}</code>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            mode="icon"
            className="composer-slash-chip-clear"
            aria-label={t(`移除指令 /${command.name}`, `Remove command /${command.name}`)}
            title={t('移除指令', 'Remove command')}
            onClick={onClear}
          >
            <X size={12} aria-hidden="true" />
          </Button>
        </span>
        <span className="composer-slash-chip-hint">
          {command.argumentHint ? `${command.description} · ${command.argumentHint}` : command.description}
        </span>
      </div>
      {mcpArguments.length > 0 && onMcpArgChange && (
        <div className="composer-mcp-args" data-columns={mcpArguments.length > 1 ? 'multi' : 'single'}>
          {mcpArguments.map((arg, index) => {
            const invalid = missingArg === arg.name
            return (
              <label key={arg.name} className="composer-mcp-arg-field">
                <span className="composer-mcp-arg-label">
                  <code>{arg.name}</code>
                  {arg.required && <em aria-hidden="true">*</em>}
                </span>
                <Input
                  autoFocus={index === 0}
                  value={mcpArgs?.[arg.name] ?? ''}
                  aria-label={arg.name}
                  aria-invalid={invalid || undefined}
                  placeholder={arg.description || (arg.required ? t('必填参数', 'Required') : t('可选参数', 'Optional'))}
                  onChange={event => onMcpArgChange(arg.name, event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      onClear()
                    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      onSubmit?.()
                    }
                  }}
                />
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function SlashCommandMenu({
  sections,
  allItems,
  query,
  activeIndex,
  originFilter,
  loadingDynamic = false,
  onOriginFilterChange,
  onActiveIndexChange,
  onSelect,
  onRefresh,
}: {
  sections: readonly SlashCommandSection[]
  allItems: readonly SlashCommandItem[]
  query: string
  activeIndex: number
  originFilter: SlashCommandOrigin | 'all'
  loadingDynamic?: boolean
  onOriginFilterChange: (origin: SlashCommandOrigin | 'all') => void
  onActiveIndexChange: (index: number) => void
  onSelect: (item: SlashCommandItem) => void
  onRefresh?: () => void
}) {
  const { t } = useUiLanguage()
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const lastSizeRef = useRef<{ width: number; height: number } | null>(null)
  const resizeAnimRef = useRef<Animation | null>(null)
  const skipScrollRef = useRef(false)
  const flatItems = useMemo(() => sections.flatMap(section => section.items), [sections])

  const animatePopoverHeight = (
    el: HTMLDivElement,
    from: { width: number; height: number },
    next: { width: number; height: number },
  ) => {
    if (prefersReducedMotion() || typeof el.animate !== 'function') return
    const dw = Math.abs(next.width - from.width)
    const dh = Math.abs(next.height - from.height)
    if (from.height <= 0 || next.height <= 0 || (dh < 2 && dw < 4)) return

    const anim = el.animate(
      [
        { height: `${from.height}px`, ...(dw >= 4 ? { width: `${from.width}px` } : {}) },
        { height: `${next.height}px`, ...(dw >= 4 ? { width: `${next.width}px` } : {}) },
      ],
      { duration: POPUP_SPRING_DURATION, easing: SHARED_MORPH_EASING },
    )
    resizeAnimRef.current = anim
    const cleanup = () => {
      if (resizeAnimRef.current === anim) resizeAnimRef.current = null
    }
    anim.addEventListener('finish', cleanup, { once: true })
    anim.addEventListener('cancel', cleanup, { once: true })
  }

  useLayoutEffect(() => {
    const el = popoverRef.current
    if (!el) return
    let from = lastSizeRef.current
    if (resizeAnimRef.current) {
      from = { width: el.offsetWidth, height: el.offsetHeight }
      resizeAnimRef.current.cancel()
      resizeAnimRef.current = null
    }
    const next = { width: el.offsetWidth, height: el.offsetHeight }
    lastSizeRef.current = next
    if (from) animatePopoverHeight(el, from, next)
  }, [sections, originFilter, query, loadingDynamic])

  useEffect(() => {
    const onResize = () => {
      const el = popoverRef.current
      if (!el) return
      let from = lastSizeRef.current
      if (resizeAnimRef.current) {
        from = { width: el.offsetWidth, height: el.offsetHeight }
        resizeAnimRef.current.cancel()
        resizeAnimRef.current = null
      }
      const next = { width: el.offsetWidth, height: el.offsetHeight }
      lastSizeRef.current = next
      if (from) animatePopoverHeight(el, from, next)
    }
    window.addEventListener('resize', onResize, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      resizeAnimRef.current?.cancel()
      resizeAnimRef.current = null
    }
  }, [])

  const originCounts = useMemo(() => {
    const counts = new Map<SlashCommandOrigin, number>()
    for (const item of allItems) counts.set(item.origin, (counts.get(item.origin) ?? 0) + 1)
    return counts
  }, [allItems])

  const availableOrigins = useMemo(() => {
    const order: SlashCommandOrigin[] = ['session', 'crewmesh', 'skill', 'mcp', 'harness']
    return order.filter(origin => (originCounts.get(origin) ?? 0) > 0)
  }, [originCounts])

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [originFilter])

  useEffect(() => {
    if (skipScrollRef.current) {
      skipScrollRef.current = false
      return
    }
    const node = listRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  function originTabLabel(origin: SlashCommandOrigin | 'all'): string {
    switch (origin) {
      case 'all': return t('全部', 'All')
      case 'session': return t('会话', 'Session')
      case 'crewmesh': return 'CrewMesh'
      case 'skill': return t('技能', 'Skills')
      case 'mcp': return 'MCP'
      case 'harness': return t('Runtime', 'Runtime')
    }
  }

  function groupHeading(group: SlashCommandGroup): string {
    switch (group) {
      case 'recent': return t('最近使用', 'Recent')
      case 'session': return t('当前会话', 'Session')
      case 'skill': return t('技能（Skills）', 'Skills')
      case 'mcp': return t('MCP 指令', 'MCP prompts')
      case 'workspace': return t('CrewMesh 工作区', 'CrewMesh workspace')
      case 'runtime': return t('快捷控制', 'Controls')
    }
  }

  let runningIndex = 0

  return (
    <div
      ref={popoverRef}
      className="slash-command-popover"
      aria-label={t('斜杠指令菜单', 'Slash command menu')}
      onMouseDown={event => event.preventDefault()}
    >
      <div ref={listRef} className="slash-command-list">
        <div className="slash-command-header">
          <div className="slash-command-tabs">
            {availableOrigins.length > 1 && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className={`slash-command-tab${originFilter === 'all' ? ' active' : ''}`}
                  aria-pressed={originFilter === 'all'}
                  onClick={() => onOriginFilterChange('all')}
                >
                  {originTabLabel('all')}
                </Button>
                {availableOrigins.map(origin => (
                  <Button
                    key={origin}
                    type="button"
                    variant="ghost"
                    size="xs"
                    className={`slash-command-tab${originFilter === origin ? ' active' : ''}`}
                    aria-pressed={originFilter === origin}
                    onClick={() => onOriginFilterChange(origin)}
                  >
                    <span>{originTabLabel(origin)}</span>
                    {(origin === 'skill' || origin === 'mcp') && (
                      <small>{originCounts.get(origin)}</small>
                    )}
                  </Button>
                ))}
              </>
            )}
            {availableOrigins.length <= 1 && (
              <span className="slash-command-title">
                <Zap size={13} aria-hidden="true" />
                {t('斜杠指令', 'Slash commands')}
              </span>
            )}
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              mode="icon"
              className="slash-command-refresh"
              aria-label={t('刷新指令列表', 'Refresh commands')}
              title={t('刷新指令列表', 'Refresh commands')}
              disabled={loadingDynamic}
              onClick={onRefresh}
            >
              <RefreshCw size={13} className={loadingDynamic ? 'spin' : undefined} aria-hidden="true" />
            </Button>
          )}
        </div>

        <div className="slash-command-body">
          {flatItems.length === 0 ? (
            <div className="slash-command-empty">
              {query
                ? t(`没有匹配 “/${query}” 的指令`, `No commands matching “/${query}”`)
                : t('当前上下文暂无可用斜杠指令', 'No slash commands available in this context')}
            </div>
          ) : (
            sections.map(section => (
              <div key={section.group} className="slash-command-section">
                {!query && (
                  <div className="slash-command-section-label">{groupHeading(section.group)}</div>
                )}
                <div className="slash-command-items">
                  {section.items.map(item => {
                    const index = runningIndex++
                    const active = index === activeIndex
                    return (
                      <Button
                        key={item.id}
                        type="button"
                        variant="ghost"
                        className="slash-command-item"
                        data-active={active ? 'true' : undefined}
                        onMouseEnter={() => {
                          if (index === activeIndex) return
                          skipScrollRef.current = true
                          onActiveIndexChange(index)
                        }}
                        onClick={() => onSelect(item)}
                      >
                        <span className="slash-command-icon" data-origin={item.origin}>
                          <SlashCommandIconGlyph icon={item.icon} size={14} />
                        </span>
                        <span className="slash-command-copy">
                          <span className="slash-command-primary">
                            <code>/{item.name}</code>
                            {item.argumentHint && (
                              <span className="slash-command-arg">{item.argumentHint}</span>
                            )}
                          </span>
                          <span className="slash-command-desc">{item.description}</span>
                        </span>
                        <span className="slash-command-meta">
                          <span className="slash-command-badge" data-origin={item.origin}>
                            {item.originLabel}
                          </span>
                          <span className="slash-command-enter" aria-hidden="true">↵</span>
                        </span>
                      </Button>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="slash-command-footer">
        <span className="slash-command-hints">
          <span><kbd>↑↓</kbd> {t('选择', 'Navigate')}</span>
          <span><kbd>↵</kbd> {t('执行', 'Run')}</span>
          <span><kbd>Tab</kbd> {t('补全', 'Complete')}</span>
          <span><kbd>Esc</kbd> {t('关闭', 'Close')}</span>
        </span>
        {loadingDynamic && (
          <span className="slash-command-status">{t('正在发现扩展指令…', 'Discovering commands…')}</span>
        )}
      </div>
    </div>
  )
}
