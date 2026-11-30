import { useEffect, useState, type ReactNode } from 'react'
import type { Activity, CodexFileChange, CodexFollowUp, CodexReasoningSummary, Turn } from '../../shared/assistant'
import { parseReplyQuotePrefix } from '../../shared/reply-quote'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { LoadingStatus, MiniSpinner, PixelLoader, SparkleMark, useElapsedMs } from './ui-kit/AiPrimitives'
import { Button } from './ui-kit/Button'
import { Check, ChevronDown, ChevronRight, CircleCheck, FileText, MessageCircleMore, Search, SquareTerminal, Wrench, Zap } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'

const activityKinds = ['command', 'edit', 'search', 'read', 'tool'] as const
function activityKind(tool: string): typeof activityKinds[number] {
  if (tool === 'commandExecution') return 'command'
  if (tool === 'fileChange') return 'edit'
  if (tool === 'webSearch') return 'search'
  if (tool === 'imageView') return 'read'
  return 'tool'
}

const icons = { command: SquareTerminal, edit: FileText, search: Search, read: FileText, tool: Wrench }

function diffCounts(diff?: string): { added: number; removed: number } | undefined {
  if (!diff) return undefined
  let added = 0
  let removed = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line[0] === '+') added += 1
    else if (line[0] === '-') removed += 1
  }
  return added || removed ? { added, removed } : undefined
}

function formatDurationSeconds(ms: number | undefined, t: (zh: string, en: string) => string): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return undefined
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return t(`${seconds} 秒`, `${seconds}s`)
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return remainder > 0 ? t(`${minutes} 分 ${remainder} 秒`, `${minutes}m ${remainder}s`) : t(`${minutes} 分`, `${minutes}m`)
}

function FileChanges({ files }: { files: CodexFileChange[] }) {
  const { t } = useUiLanguage()
  const labels = { add: t('新增', 'Added'), delete: t('删除', 'Deleted'), update: t('修改', 'Modified'), rename: t('重命名', 'Renamed') }
  return <Accordion type="multiple" className="codex-changed-files" aria-label={t('文件变更', 'File changes')}>
    {files.map((file, index) => {
      const counts = diffCounts(file.diff)
      return <AccordionItem key={`${index}:${file.path}`} value={`${index}`}>
        <AccordionTrigger disabled={!file.diff} className="chat-file-row">
          <FileText size={14} aria-hidden="true" /><span title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}>{file.previousPath ? `${file.previousPath} → ` : ''}{file.path}</span>
          {counts ? <small className="bui-diff-stats">
            {counts.added > 0 && <span className="bui-diff-add">+{counts.added}</span>}
            {counts.removed > 0 && <span className="bui-diff-del">−{counts.removed}</span>}
          </small> : <small data-change-kind={file.kind}>{labels[file.kind]}</small>}
        </AccordionTrigger>
        {file.diff && <AccordionContent><pre className="codex-diff" tabIndex={0} aria-label={t('文件补丁', 'File patch')}>{file.diff.split('\n').map((line, offset) =>
          <span key={offset} data-diff-line={line.startsWith('+++') || line.startsWith('---') ? undefined : line[0] === '+' ? 'add' : line[0] === '-' ? 'delete' : undefined}>{line}{'\n'}</span>)}</pre></AccordionContent>}
      </AccordionItem>
    })}
  </Accordion>
}

function toolPreviewText(item: Activity, kind: typeof activityKinds[number]): string | undefined {
  if (kind === 'edit' && item.files?.length) {
    const first = item.files[0].path
    return item.files.length > 1 ? `${first} +${item.files.length - 1}` : first
  }
  const raw = item.input?.replace(/\s+/g, ' ').trim()
  return raw || undefined
}

const VISIBLE_COMPLETED_TOOLS = 6

function ToolActivityGroup({ items }: { items: Activity[] }) {
  const { t } = useUiLanguage()
  const [showAll, setShowAll] = useState(false)
  const labels = {
    command: t('运行命令', 'Command'),
    edit: t('编辑文件', 'Edit file'),
    search: t('网页搜索', 'Web search'),
    read: t('读取文件', 'Read file'),
    tool: t('工具调用', 'Tool call'),
  } as const
  const state = { running: t('运行中', 'Running'), completed: t('已完成', 'Completed'), failed: t('失败', 'Failed'), interrupted: t('已中断', 'Interrupted') }
  const running = items.some(item => item.state === 'running')
  const collapsible = !running && items.length > VISIBLE_COMPLETED_TOOLS
  const visibleItems = collapsible && !showAll ? items.slice(0, VISIBLE_COMPLETED_TOOLS) : items
  const hiddenCount = items.length - visibleItems.length

  return (
    <div className="codex-tool-group" data-running={running ? 'true' : undefined}>
      <Accordion type="multiple" className="codex-tool-stream" aria-label={t('工具调用', 'Tool calls')}>
        {visibleItems.map((item, index) => {
          const kind = activityKind(item.tool)
          const Icon = icons[kind]
          const preview = toolPreviewText(item, kind)
          const expandable = Boolean(item.input || item.output || item.files?.length)
          const cleanExit = item.state === 'completed' && (item.exitCode === undefined || item.exitCode === 0)
          return (
            <AccordionItem
              key={item.id}
              value={item.id}
              className="chat-tool-row"
              data-state-label={item.state}
              data-expandable={expandable ? 'true' : 'false'}
              style={{ animationDelay: `${Math.min(index, 6) * 45}ms` }}
            >
              <AccordionTrigger disabled={!expandable}>
                <span className="bui-tool-icon-swap" aria-hidden="true">
                  {item.state === 'running' ? <MiniSpinner /> : <Icon size={14} />}
                  {expandable && <ChevronRight size={13} className="bui-tool-swap-chevron" />}
                </span>
                <span className="chat-tool-label">{kind === 'tool' ? item.tool : labels[kind]}</span>
                {preview && <code className="bui-tool-chip" title={preview}>{preview}</code>}
                <small className="chat-tool-result" title={state[item.state]}>
                  {cleanExit
                    ? <Check size={12} aria-hidden="true" />
                    : item.exitCode !== undefined && item.exitCode !== 0
                      ? t(`退出码 ${item.exitCode}`, `Exit ${item.exitCode}`)
                      : state[item.state]}
                </small>
              </AccordionTrigger>
              {expandable && (
                <AccordionContent>
                  <div className="chat-tool-detail">
                    {item.input && <pre className="chat-tool-input">{kind === 'command' && <span aria-hidden="true">$ </span>}{item.input}</pre>}
                    {!!item.files?.length && <FileChanges files={item.files} />}
                    {item.output && <pre className="codex-command-output" tabIndex={0} aria-label={t('工具输出', 'Tool output')}>{item.output}</pre>}
                  </div>
                </AccordionContent>
              )}
            </AccordionItem>
          )
        })}
      </Accordion>
      {collapsible && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="codex-tool-expand"
          onClick={() => setShowAll(value => !value)}
        >
          <ChevronDown size={13} className={showAll ? 'is-open' : undefined} aria-hidden="true" />
          <span>{showAll ? t('收起部分工具调用', 'Show fewer tool calls') : t(`展开其余 ${hiddenCount} 项工具调用`, `Show ${hiddenCount} more tool calls`)}</span>
        </Button>
      )}
    </div>
  )
}

type Row = { offset: number; order?: number } & (
  { kind: 'tool'; item: Activity } | { kind: 'steer' | 'notice'; item: CodexFollowUp } | { kind: 'reasoning'; item: CodexReasoningSummary })

export function ChatTurnStatus({ turn, runtimeLabel, externalStatus, waiting }: { turn: Turn; runtimeLabel: string; externalStatus?: string; waiting?: boolean }) {
  const { t } = useUiLanguage()
  if (turn.state !== 'starting' && turn.state !== 'running' && turn.state !== 'stopping') return null
  const hasVisibleTrace = Boolean(
    turn.activity.length ||
    turn.reasoning?.length ||
    turn.steered?.length ||
    turn.codexNotices?.length,
  )
  const machineStatus = turn.state === 'running' && (hasVisibleTrace || turn.streamPhase) ? undefined : externalStatus
  if (!machineStatus && !waiting && hasVisibleTrace) return null
  const phase = turn.state !== 'running' ? turn.state : waiting ? 'waiting' : turn.streamPhase ?? 'working'
  const labels = {
    starting: t(`正在准备 ${runtimeLabel}`, `Starting ${runtimeLabel}`), stopping: t('正在停止', 'Stopping'), waiting: t('等待你的处理', 'Waiting for you'),
    replying: t('正在回复', 'Writing reply'), thinking: t('正在思考', 'Thinking'), tool: t('正在执行工具', 'Running tools'), working: t('正在处理', 'Working'),
  }
  const variant = waiting || phase === 'starting' ? 'orbit' : phase === 'replying' ? 'dots' : 'drive'
  return <LoadingStatus
    className="chat-stream-status"
    label={machineStatus ?? labels[phase]}
    variant={variant}
    startedAt={turn.execution?.startedAt}
  />
}

function reasoningPartsText(item: CodexReasoningSummary): string {
  return Object.entries(item.parts)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, part]) => part.trim())
    .filter(Boolean)
    .join('\n\n')
}

function sortedTurnRows(turn: Turn, splitReply: boolean): Row[] {
  return [
    ...turn.activity.map((item): Row => ({ kind: 'tool', offset: splitReply ? item.replyOffset ?? 0 : 0, order: item.order, item })),
    ...(turn.steered ?? []).map((item): Row => ({ kind: 'steer', offset: splitReply ? item.replyOffset : 0, order: item.order, item })),
    ...(turn.codexNotices ?? []).map((item): Row => ({ kind: 'notice', offset: splitReply ? item.replyOffset : 0, order: item.order, item })),
    ...(turn.reasoning ?? []).map((item): Row => ({ kind: 'reasoning', offset: splitReply ? item.replyOffset : 0, order: item.order, item })),
  ].sort((a, b) => a.offset - b.offset || (a.order ?? 0) - (b.order ?? 0))
}

export interface TurnTraceExcerpt {
  narration: string[]
  reasoning: string[]
  tools: string[]
  changedFiles: string[]
  finalReply: string
}

export function extractTurnTrace(turn: Turn, splitReply = true): TurnTraceExcerpt {
  const rows = sortedTurnRows(turn, splitReply)
  const narration: string[] = []
  const reasoning: string[] = []
  const tools: string[] = []
  let previous = 0
  for (const row of rows) {
    const offset = Math.max(previous, Math.min(turn.reply.length, row.offset))
    const reply = turn.reply.slice(previous, offset).trim()
    if (reply) narration.push(reply)
    if (row.kind === 'tool') {
      const summary = row.item.input ? `${row.item.tool}: ${row.item.input}` : row.item.tool
      tools.push(summary)
    } else if (row.kind === 'reasoning') {
      const text = reasoningPartsText(row.item)
      if (text) reasoning.push(text)
    }
    previous = offset
  }
  const rawTail = turn.reply.slice(previous).trim()
  const cleanTail = parseReplyQuotePrefix(rawTail, [], false).cleanedText.trim()
  const cleanWhole = parseReplyQuotePrefix(turn.reply, [], false).cleanedText.trim()
  const changedFiles = (turn.changedFiles ?? []).map(file => `${file.kind}: ${file.path}`)
  return { narration, reasoning, tools, changedFiles, finalReply: cleanTail || cleanWhole }
}

export function extractFinalReply(turn: Turn, splitReply = true): string {
  return extractTurnTrace(turn, splitReply).finalReply
}

function TurnProcessTrace({
  turn,
  activeRun,
  hasFinalReply,
  traceSteps,
}: {
  turn: Turn
  activeRun: boolean
  hasFinalReply: boolean
  traceSteps: { key: string; node: ReactNode }[]
}) {
  const { t } = useUiLanguage()
  const hasThinking = turn.reasoning?.some(item => item.state === 'thinking') ?? false
  const hasRunningTool = turn.activity.some(item => item.state === 'running')
  const traceActive = activeRun && (hasThinking || hasRunningTool || !hasFinalReply)
  const expandable = traceSteps.length > 0
  const defaultOpen = traceActive && expandable
  const [open, setOpen] = useState(defaultOpen)
  const [userToggled, setUserToggled] = useState(false)
  const elapsedMs = useElapsedMs(turn.execution?.startedAt, traceActive)

  useEffect(() => {
    if (!userToggled) setOpen(defaultOpen)
  }, [defaultOpen, userToggled])

  const finishedMs = !traceActive && turn.execution && typeof turn.execution.finishedAt === 'number' &&
      Number.isFinite(turn.execution.startedAt) && Number.isFinite(turn.execution.finishedAt) &&
      turn.execution.finishedAt >= turn.execution.startedAt
    ? turn.execution.finishedAt - turn.execution.startedAt
    : undefined
  const durationLabel = formatDurationSeconds(traceActive ? elapsedMs : finishedMs, t)
  const toolCount = turn.activity.length

  const activePhaseLabel = hasRunningTool || turn.streamPhase === 'tool'
    ? t('正在执行工具', 'Running tools')
    : hasThinking || turn.streamPhase === 'thinking'
      ? t('正在思考', 'Thinking')
      : t('正在处理', 'Working')

  const finishedLabel = turn.state === 'stopped' || turn.state === 'failed'
    ? t('思考已中断', 'Interrupted')
    : t('已思考', 'Thought')

  const titleLabel = traceActive ? activePhaseLabel : finishedLabel
  const toolHint = !traceActive && toolCount > 0
    ? t(`· ${toolCount} 次工具调用`, `· ${toolCount} ${toolCount === 1 ? 'tool call' : 'tool calls'}`)
    : undefined

  return (
    <div className="codex-turn-trace" data-active={traceActive ? 'true' : undefined} data-state={turn.state}>
      {expandable ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="codex-turn-trace-trigger"
          aria-expanded={open}
          onClick={() => {
            setUserToggled(true)
            setOpen(value => !value)
          }}
        >
          {traceActive ? <PixelLoader variant="drive" size="sm" /> : <SparkleMark size={14} />}
          <span className={traceActive ? 'codex-turn-trace-title bui-shimmer-text' : 'codex-turn-trace-title'}>
            {titleLabel}
          </span>
          {durationLabel && <span className="codex-turn-trace-meta">{durationLabel}</span>}
          {toolHint && <span className="codex-turn-trace-meta">{toolHint}</span>}
          <ChevronRight size={14} className="codex-turn-trace-chevron" aria-hidden="true" />
        </Button>
      ) : (
        <div className="codex-turn-trace-trigger" data-static="true" role="status">
          {traceActive ? <PixelLoader variant="drive" size="sm" /> : <SparkleMark size={14} />}
          <span className={traceActive ? 'codex-turn-trace-title bui-shimmer-text' : 'codex-turn-trace-title'}>
            {titleLabel}
          </span>
          {durationLabel && <span className="codex-turn-trace-meta">{durationLabel}</span>}
        </div>
      )}
      {expandable && (
        <div className="codex-trace-collapse" data-open={open ? 'true' : 'false'}>
          <div className="codex-trace-collapse-inner">
            <div className="codex-turn-trace-body">
              <span className="codex-turn-trace-guide" aria-hidden="true" />
              <div className="codex-turn-trace-steps">
                {traceSteps.map(({ key, node }) => (
                  <div key={key} className="codex-trace-step">{node}</div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function CodexTurnFlow({ turn, runtimeLabel, renderReply, splitReply = true }: {
  turn: Turn; runtimeLabel: string; renderReply: (text: string, streaming?: boolean) => ReactNode; splitReply?: boolean
}) {
  const { t } = useUiLanguage()
  const rows = sortedTurnRows(turn, splitReply)
  const traceSteps: { key: string; node: ReactNode }[] = []

  let previous = 0
  let toolGroup: Activity[] = []
  let reasoningGroup: CodexReasoningSummary[] = []

  function flushTools() {
    if (!toolGroup.length) return
    const items = toolGroup
    toolGroup = []
    traceSteps.push({ key: `activity:${items[0].id}`, node: <ToolActivityGroup items={items} /> })
  }

  function flushReasoning() {
    if (!reasoningGroup.length) return
    const items = reasoningGroup
    reasoningGroup = []
    const thinking = items.some(item => item.state === 'thinking')
    const text = items.map(reasoningPartsText).filter(Boolean).join('\n\n')
    if (text) {
      traceSteps.push({
        key: `reasoning:${items[0].id}`,
        node: <div className="codex-trace-reasoning">{renderReply(text, thinking)}</div>,
      })
    }
  }

  const streamingReply = turn.state === 'running' && turn.streamPhase === 'replying'
  for (const row of rows) {
    const offset = Math.max(previous, Math.min(turn.reply.length, row.offset))
    const rawReply = turn.reply.slice(previous, offset)
    const reply = (previous === 0 ? parseReplyQuotePrefix(rawReply, [], streamingReply).cleanedText : rawReply).trim()
    if (reply) {
      flushTools()
      flushReasoning()
      traceSteps.push({
        key: `reply:${previous}`,
        node: <div className="codex-trace-narration">{renderReply(reply)}</div>,
      })
    }
    if (row.kind === 'tool') {
      flushReasoning()
      toolGroup.push(row.item)
    } else if (row.kind === 'reasoning') {
      flushTools()
      reasoningGroup.push(row.item)
    } else {
      flushTools()
      flushReasoning()
      const message = row.item
      const notice = row.kind === 'notice'
      traceSteps.push({
        key: `${row.kind}:${message.id}`,
        node: (
          <div className="codex-steered-message" data-notice={notice || undefined}>
            <small>{notice ? <MessageCircleMore size={14} aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />}
              {notice ? t(`${runtimeLabel} 提醒`, `${runtimeLabel} notice`) : t('已引导当前回复', 'Steered this reply')}</small>
            {notice ? renderReply(message.text) : <p>{message.text}</p>}
          </div>
        ),
      })
    }
    previous = offset
  }
  flushTools()
  flushReasoning()

  const rawTail = turn.reply.slice(previous)
  const tail = parseReplyQuotePrefix(rawTail, [], streamingReply).cleanedText.trim()
  const activeRun = turn.state === 'starting' || turn.state === 'running' || turn.state === 'stopping'
  const hasReasoning = Boolean(turn.reasoning?.length)
  const showTrace = traceSteps.length > 0 || hasReasoning

  return <>
    {showTrace && (
      <div className="codex-flow-row codex-trace-row">
        <TurnProcessTrace
          turn={turn}
          activeRun={activeRun}
          hasFinalReply={Boolean(tail)}
          traceSteps={traceSteps}
        />
      </div>
    )}
    {tail && (
      <div className="codex-flow-row codex-final-reply">
        {renderReply(tail, streamingReply)}
      </div>
    )}
  </>
}

export function CodexChangedFiles({ turn }: { turn: Turn }) {
  const { t } = useUiLanguage()
  const fallback = new Map<string, CodexFileChange>()
  for (const item of turn.activity) if (item.state === 'completed') for (const file of item.files ?? []) fallback.set(file.path, file)
  const files = turn.changedFiles ?? [...fallback.values()]
  if (!files.length || turn.state === 'starting' || turn.state === 'running' || turn.state === 'stopping') return null
  return <Accordion type="single" collapsible className="codex-file-summary" aria-label={t('本轮文件变更', 'Turn file changes')}>
    <AccordionItem value="files"><AccordionTrigger className="chat-file-summary-trigger"><CircleCheck size={17} aria-hidden="true" />
      <span>{t(`已变更 ${files.length} 个文件`, `${files.length} ${files.length === 1 ? 'file' : 'files'} changed`)}</span>
      <small>{t('查看变更', 'View changes')}<ChevronRight size={13} aria-hidden="true" /></small>
    </AccordionTrigger><AccordionContent><FileChanges files={files} /></AccordionContent></AccordionItem>
  </Accordion>
}
