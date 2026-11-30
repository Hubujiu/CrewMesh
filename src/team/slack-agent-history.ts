export class SlackAgentHistoryError extends Error {
  constructor(readonly state: 'invalid' | 'rate_limited' | 'missing_scope' | 'permission' | 'timeout' | 'unavailable', message: string, readonly retryAt?: number) {
    super(message)
  }
}

const tsPattern = /^\d{1,16}\.\d{6}$/
const tsKey = (value: string) => value.padStart(23, '0')
export type SlackAgentHistoryContinuation = { cursor: string; boundaryTs?: string } | { cursor?: never; boundaryTs: string }
const validCursor = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9+/_=-]{1,512}$/.test(value)

/** Fetch one explicitly requested page; caller enforces its own authorization and consent. */
export async function fetchSlackAgentHistory(token: string, input: { channelId: string; messageTs: string; threadTs: string; kind: 'channel' | 'thread'; continuation?: SlackAgentHistoryContinuation }, request: typeof fetch = fetch): Promise<{ items: { id: string; text: string; threadRoot?: true }[]; truncated: boolean; next?: SlackAgentHistoryContinuation }> {
  if (typeof token !== 'string' || !/^xoxb-[A-Za-z0-9-]{10,240}$/.test(token) || !input || typeof input.channelId !== 'string' || !/^[CG][A-Z0-9]{5,63}$/.test(input.channelId) ||
    typeof input.messageTs !== 'string' || !tsPattern.test(input.messageTs) || typeof input.threadTs !== 'string' || !tsPattern.test(input.threadTs) ||
    tsKey(input.threadTs) > tsKey(input.messageTs) || (input.kind !== 'channel' && input.kind !== 'thread')) {
    throw new SlackAgentHistoryError('invalid', 'Slack 历史请求无效。')
  }
  const continuation = input.continuation
  const cursor = continuation?.cursor, boundary = continuation?.boundaryTs
  if (continuation !== undefined && (!continuation || typeof continuation !== 'object' || Array.isArray(continuation) ||
    Object.keys(continuation).some(field => field !== 'cursor' && field !== 'boundaryTs') || cursor === undefined && boundary === undefined ||
    cursor !== undefined && !validCursor(cursor) ||
    boundary !== undefined && (typeof boundary !== 'string' || !tsPattern.test(boundary) || tsKey(boundary) >= tsKey(input.messageTs) ||
      input.kind === 'thread' && tsKey(boundary) < tsKey(input.threadTs)))) {
    throw new SlackAgentHistoryError('invalid', 'Slack 历史分页无效。')
  }
  const url = new URL(`https://slack.com/api/conversations.${input.kind === 'thread' ? 'replies' : 'history'}`)
  url.searchParams.set('channel', input.channelId); url.searchParams.set('latest', input.messageTs); url.searchParams.set('inclusive', 'false'); url.searchParams.set('limit', '15')
  if (input.kind === 'thread') url.searchParams.set('ts', input.threadTs)
  if (cursor) url.searchParams.set('cursor', cursor)
  if (boundary) url.searchParams.set(input.kind === 'thread' ? 'oldest' : 'latest', boundary)
  const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new SlackAgentHistoryError('timeout', 'Slack 历史请求超时，请稍后重试。')) }, 6000) })
    return await Promise.race([(async () => {
      const response = await request(url.toString(), { method: 'GET', redirect: 'error', signal: controller.signal, headers: { authorization: `Bearer ${token}` } })
      if (controller.signal.aborted) { void response.body?.cancel().catch(() => undefined); throw new SlackAgentHistoryError('timeout', 'Slack 历史请求超时，请稍后重试。') }
      if (response.status === 429) {
        const retry = response.headers.get('retry-after'), seconds = retry && /^\d{1,8}$/.test(retry) ? Math.max(1, Number(retry)) : 60
        void response.body?.cancel().catch(() => undefined)
        throw new SlackAgentHistoryError('rate_limited', 'Slack 限流中，请稍后重试。', Date.now() + seconds * 1000)
      }
      if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw new SlackAgentHistoryError('unavailable', 'Slack 历史暂不可用。') }
      const reader = response.body?.getReader(); if (!reader) throw new SlackAgentHistoryError('unavailable', 'Slack 历史响应无效。')
      const chunks: Uint8Array[] = []; let size = 0
      while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length
        if (size > 131072) { void reader.cancel().catch(() => undefined); throw new SlackAgentHistoryError('unavailable', 'Slack 历史响应过大。') } chunks.push(part.value) }
      let data: any
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new SlackAgentHistoryError('unavailable', 'Slack 历史响应无效。') }
      if (data?.ok !== true) {
        if (data?.error === 'missing_scope') throw new SlackAgentHistoryError('missing_scope', 'Slack 应用缺少频道历史权限，请更新授权。')
        if (['not_in_channel', 'channel_not_found', 'no_permission', 'invalid_auth', 'token_revoked', 'token_expired', 'thread_not_found'].includes(data?.error)) throw new SlackAgentHistoryError('permission', 'Slack 频道或线程不可访问，请检查应用权限。')
        if (data?.error === 'ratelimited') throw new SlackAgentHistoryError('rate_limited', 'Slack 限流中，请稍后重试。', Date.now() + 60_000)
        throw new SlackAgentHistoryError('unavailable', 'Slack 历史暂不可用。')
      }
      if (!Array.isArray(data.messages) || data.messages.length > 15) throw new SlackAgentHistoryError('unavailable', 'Slack 历史响应无效。')
      const seen = new Set<string>(), items: { id: string; text: string; threadRoot?: true }[] = []
      const rawTimes: string[] = data.messages.flatMap((item: any) => typeof item?.ts === 'string' && tsPattern.test(item.ts) && tsKey(item.ts) < tsKey(input.messageTs) &&
        (item.channel === undefined || item.channel === input.channelId) &&
        (input.kind !== 'thread' || tsKey(item.ts) >= tsKey(input.threadTs) && (item.ts === input.threadTs || item.thread_ts === input.threadTs)) &&
        (!boundary || (input.kind === 'thread' ? tsKey(item.ts) > tsKey(boundary) : tsKey(item.ts) < tsKey(boundary))) ? [item.ts] : [])
      for (const item of data.messages) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || item.type !== 'message' || item.subtype !== undefined || item.bot_id !== undefined || item.bot_profile !== undefined || item.app_id !== undefined ||
          item.channel !== undefined && item.channel !== input.channelId ||
          typeof item.user !== 'string' || !/^[UW][A-Z0-9]{5,63}$/.test(item.user) || typeof item.ts !== 'string' || !tsPattern.test(item.ts) || tsKey(item.ts) >= tsKey(input.messageTs) ||
          !rawTimes.includes(item.ts) || typeof item.text !== 'string' || !item.text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(item.text) ||
          (input.kind === 'thread' ? item.ts !== input.threadTs && item.thread_ts !== input.threadTs : item.thread_ts !== undefined && item.thread_ts !== item.ts) || seen.has(item.ts)) continue
        seen.add(item.ts)
        items.push({ id: item.ts, text: Buffer.from(item.text, 'utf8').subarray(0, 1024).toString('utf8').replace(/\uFFFD$/, ''),
          ...(input.kind === 'channel' && Number.isSafeInteger(item.reply_count) && item.reply_count > 0 ? { threadRoot: true as const } : {}) })
      }
      items.sort((a, b) => tsKey(a.id).localeCompare(tsKey(b.id)))
      const returnedCursor = data.response_metadata?.next_cursor
      let next: SlackAgentHistoryContinuation | undefined
      if (validCursor(returnedCursor) && returnedCursor !== cursor) next = { cursor: returnedCursor, ...(boundary ? { boundaryTs: boundary } : {}) }
      else if (data.has_more === true && rawTimes.length) {
        rawTimes.sort((a, b) => tsKey(a).localeCompare(tsKey(b)))
        next = { boundaryTs: input.kind === 'thread' ? rawTimes[rawTimes.length - 1] : rawTimes[0] }
      }
      return { items, truncated: data.has_more === true || validCursor(returnedCursor), ...(next ? { next } : {}) }
    })(), timeout])
  } catch (error) {
    if (error instanceof SlackAgentHistoryError) throw error
    throw new SlackAgentHistoryError('unavailable', 'Slack 历史暂不可用。')
  } finally { if (timer) clearTimeout(timer) }
}
