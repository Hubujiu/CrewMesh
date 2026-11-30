import type { CodexEvent } from '../shared/codex-acp.js'
import type { PairedRunProgress } from '../shared/paired-run-progress.js'
import { pairedRunReasoningLimit, pairedRunReplyLimit, pairedRunToolLimit } from '../shared/paired-run-progress.js'
import type { CopilotEvent } from '../runtime/copilot.js'
import { MachineHttpError } from './machine.js'

export function publishPairedRunProgress(send: (progress: PairedRunProgress) => Promise<Record<string, unknown>>, signal: AbortSignal) {
  let latest: PairedRunProgress | undefined
  let acknowledged = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight: Promise<void> | undefined
  let closed = false

  async function flush() {
    if (closed || signal.aborted || !latest || latest.revision <= acknowledged) return
    const revision = latest.revision
    try {
      const result = await send(latest)
      if (result.accepted !== true) closed = true
      else acknowledged = revision
    } catch (error) {
      if (error instanceof MachineHttpError && [400, 404, 405, 413].includes(error.status)) closed = true
    }
  }

  function schedule() {
    if (closed || signal.aborted || timer || inFlight || !latest || latest.revision <= acknowledged) return
    timer = setTimeout(() => {
      timer = undefined
      inFlight = flush().finally(() => { inFlight = undefined; schedule() })
    }, 300)
  }

  return {
    report(progress: PairedRunProgress) { latest = progress; schedule() },
    async finish() {
      await inFlight
      clearTimeout(timer)
      await flush()
      closed = true
    },
  }
}

export function boundedRunReply(text: string) {
  return text.replace(/\0/g, '').slice(0, pairedRunReplyLimit).replace(/[\uD800-\uDBFF]$/, '')
}

export function pairedRunProgress(report: (progress: PairedRunProgress) => void) {
  const progress: PairedRunProgress = { revision: 0, reply: '', activity: [], reasoning: [] }
  let messageId: string | undefined
  let order = 0

  function codex(event: CodexEvent) {
    switch (event.kind) {
      case 'text_delta': {
        if (!event.text || progress.reply.length >= pairedRunReplyLimit) return
        const separator = progress.reply && messageId && event.messageId && messageId !== event.messageId ? '\n\n' : ''
        progress.reply = boundedRunReply(progress.reply + separator + event.text)
        progress.streamPhase = 'replying'
        messageId = event.messageId
        break
      }
      case 'reasoning_state':
      case 'reasoning_delta': {
        const id = event.id.slice(0, 128)
        if (!id) return
        let item = progress.reasoning.find(entry => entry.id === id)
        if (!item) {
          if (progress.reasoning.length >= pairedRunReasoningLimit) return
          item = { id, state: 'thinking', parts: {}, replyOffset: progress.reply.length, order: ++order }
          progress.reasoning.push(item)
        }
        if (event.kind === 'reasoning_delta') {
          if (item.state !== 'thinking' || !Number.isInteger(event.section) || event.section < 0 || event.section >= 4) return
          item.parts[event.section] = ((item.parts[event.section] ?? '') + event.text).slice(0, 1000)
        } else if (event.state === 'completed') {
          item.state = 'completed'
          if (event.summary?.some(Boolean)) item.parts = Object.fromEntries(event.summary.slice(0, 4).map((value, index) => [index, value.slice(0, 1000)]))
        }
        if (item.state === 'thinking') progress.streamPhase = 'thinking'
        else if (progress.streamPhase === 'thinking' && !progress.reasoning.some(entry => entry.state === 'thinking')) delete progress.streamPhase
        break
      }
      case 'tool_call_started':
      case 'tool_call_ended':
      case 'tool_output': {
        const id = event.callId.slice(0, 128)
        if (!id) return
        let item = progress.activity.find(entry => entry.id === id)
        if (!item) {
          if (event.kind === 'tool_output' || !event.tool || progress.activity.length >= pairedRunToolLimit) return
          item = { id, tool: event.tool.slice(0, 256), state: 'running', input: event.input?.slice(0, 1200), replyOffset: progress.reply.length, order: ++order }
          progress.activity.push(item)
        } else if (event.kind === 'tool_call_started' || item.state !== 'running') return
        if (event.kind === 'tool_call_started') progress.streamPhase = 'tool'
        else if (event.kind === 'tool_output') item.output = ((item.output ?? '') + event.delta).slice(-2000)
        else {
          item.state = event.failed ? 'failed' : 'completed'
          if (event.output) item.output = event.output.slice(-2000)
          if (Number.isSafeInteger(event.exitCode)) item.exitCode = event.exitCode
          if (progress.streamPhase === 'tool' && !progress.activity.some(entry => entry.state === 'running')) delete progress.streamPhase
        }
        break
      }
      default: return
    }
    progress.revision++
    report(progress)
  }

  function native(event: CopilotEvent) {
    if (event.kind === 'text') codex({ kind: 'text_delta', text: event.text, messageId: event.id })
    else if (event.kind === 'toolStart') codex({ kind: 'tool_call_started', callId: event.id, tool: event.tool, input: event.input })
    else if (event.kind === 'toolEnd') codex({ kind: 'tool_call_ended', callId: event.id, failed: !event.success, output: event.output ?? '' })
  }

  return { codex, native }
}
