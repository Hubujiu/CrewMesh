import type { Turn, TurnQuote } from './assistant.js'

const MAX_REPLY_QUOTES = 3
const QUOTE_TOKEN_RE = /^\s*\[\[\s*quote\s*[:：]\s*M(\d+)\s*\]\]/i
const PARTIAL_QUOTE_PREFIX_RE = /^\s*(?:\[(?:\[(?:q(?:u(?:o(?:t(?:e(?:\s*[:：](?:\s*m(?:\d*(?:\s*\]?)?)?)?)?)?)?)?)?)?)?)$/i

export function formatTurnMessageTag(turnNumber: number): string {
  return `[M${turnNumber}]`
}

export function replyQuoteDirective(turnNumber: number): string {
  return `每条用户消息前带有短编号（如 [M1]、[M2]），当前用户消息为 [M${turnNumber}]。正常顺承上一条消息时不要输出引用标记；仅当用户明确要求引用、需要回指较早的历史消息，或一次回应多条不同问题时，在最终回复的最开头单独输出 [[quote:M编号]]（可输出多个，如 [[quote:M1]] [[quote:M2]]，随后换行写正文），客户端会自动展示为可跳转的引用卡片并隐藏标记。`
}

export interface ParsedReplyQuotes {
  cleanedText: string
  quotes: TurnQuote[]
  strippedChars: number
}

export function parseReplyQuotePrefix(
  text: string,
  turns: readonly Pick<Turn, 'id' | 'prompt' | 'authorName'>[],
  streaming = false,
): ParsedReplyQuotes {
  let cursor = 0
  const seen = new Set<string>()
  const quotes: TurnQuote[] = []

  while (cursor < text.length) {
    const rest = text.slice(cursor)
    const match = QUOTE_TOKEN_RE.exec(rest)
    if (!match) break
    cursor += match[0].length
    const index = Number.parseInt(match[1], 10) - 1
    if (Number.isInteger(index) && index >= 0 && index < turns.length && quotes.length < MAX_REPLY_QUOTES) {
      const target = turns[index]
      const body = target.prompt.trim()
      if (body && !seen.has(target.id)) {
        seen.add(target.id)
        quotes.push({
          turnId: target.id,
          part: 'prompt',
          authorName: target.authorName?.trim() || '用户',
          text: body.slice(0, 4000),
        })
      }
    }
  }

  let consumed = cursor
  if (consumed > 0) {
    const trailingSpace = /^[ \t]*\r?\n?/.exec(text.slice(consumed))
    if (trailingSpace) consumed += trailingSpace[0].length
  }

  let remaining = text.slice(consumed)
  if (streaming && remaining.length > 0 && remaining.length <= 28 && PARTIAL_QUOTE_PREFIX_RE.test(remaining)) {
    consumed = text.length
    remaining = ''
  }

  return {
    cleanedText: remaining,
    quotes,
    strippedChars: consumed,
  }
}

function lastSplitOffset(turn: Turn): number {
  let offset = 0
  for (const item of turn.activity) offset = Math.max(offset, Math.min(turn.reply.length, item.replyOffset ?? 0))
  for (const item of turn.steered ?? []) offset = Math.max(offset, Math.min(turn.reply.length, item.replyOffset))
  for (const item of turn.codexNotices ?? []) offset = Math.max(offset, Math.min(turn.reply.length, item.replyOffset))
  for (const item of turn.reasoning ?? []) offset = Math.max(offset, Math.min(turn.reply.length, item.replyOffset))
  return offset
}

function shiftOffsets(turn: Turn, cutStart: number, removedLength: number): void {
  if (removedLength <= 0) return
  const adjust = (value: number) => {
    if (value <= cutStart) return value
    return Math.max(cutStart, value - removedLength)
  }
  for (const item of turn.activity) {
    if (item.replyOffset !== undefined) item.replyOffset = adjust(item.replyOffset)
  }
  for (const item of turn.steered ?? []) item.replyOffset = adjust(item.replyOffset)
  for (const item of turn.codexNotices ?? []) item.replyOffset = adjust(item.replyOffset)
  for (const item of turn.reasoning ?? []) item.replyOffset = adjust(item.replyOffset)
}

function mergeQuotes(existing: readonly TurnQuote[] | undefined, added: readonly TurnQuote[]): TurnQuote[] {
  const result: TurnQuote[] = []
  const seen = new Set<string>()
  for (const item of [...(existing ?? []), ...added]) {
    const key = `${item.turnId}:${item.part}`
    if (seen.has(key) || result.length >= MAX_REPLY_QUOTES) continue
    seen.add(key)
    result.push(item)
  }
  return result
}

export function finalizeTurnReplyQuotes(
  turn: Turn,
  turns: readonly Pick<Turn, 'id' | 'prompt' | 'authorName'>[],
): TurnQuote[] {
  let collected = mergeQuotes(turn.replyQuotes, [])

  const head = parseReplyQuotePrefix(turn.reply, turns, false)
  if (head.strippedChars > 0) {
    turn.reply = head.cleanedText
    shiftOffsets(turn, 0, head.strippedChars)
    collected = mergeQuotes(collected, head.quotes)
  }

  const splitAt = lastSplitOffset(turn)
  if (splitAt > 0 && splitAt < turn.reply.length) {
    const tail = parseReplyQuotePrefix(turn.reply.slice(splitAt), turns, false)
    if (tail.strippedChars > 0) {
      turn.reply = turn.reply.slice(0, splitAt) + tail.cleanedText
      collected = mergeQuotes(collected, tail.quotes)
    }
  }

  turn.replyQuotes = collected.length ? collected : undefined
  return collected
}

export function previewTurnReplyQuotes(
  turn: Turn,
  turns: readonly Pick<Turn, 'id' | 'prompt' | 'authorName'>[],
  streaming: boolean,
): TurnQuote[] {
  let collected = mergeQuotes(turn.replyQuotes, [])
  const head = parseReplyQuotePrefix(turn.reply, turns, streaming)
  collected = mergeQuotes(collected, head.quotes)
  const splitAt = lastSplitOffset(turn)
  if (splitAt > 0 && splitAt < turn.reply.length) {
    const tail = parseReplyQuotePrefix(turn.reply.slice(splitAt), turns, streaming)
    collected = mergeQuotes(collected, tail.quotes)
  }
  return collected
}
