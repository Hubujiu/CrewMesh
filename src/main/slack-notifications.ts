export function slackWebhookUrl(value: string | undefined): string | undefined {
  try {
    const url = new URL(value?.trim() ?? '')
    if (url.origin === 'https://hooks.slack.com' && !url.username && !url.password && !url.search && !url.hash &&
      /^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url.pathname)) return url.href
  } catch { return undefined }
}

export async function sendSlackNotification(webhook: string | undefined, text: string, request = fetch): Promise<void> {
  const address = slackWebhookUrl(webhook)
  if (!address) throw new Error('Slack 通知地址尚未配置。')
  let response: Response
  try {
    response = await request(address, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, mrkdwn: false }),
      redirect: 'error', signal: AbortSignal.timeout(8_000),
    })
  } catch { throw new Error('无法确认 Slack 已收到通知。') }
  void response.body?.cancel().catch(() => undefined)
  if (!response.ok) throw new Error(response.status === 429 ? 'Slack 通知发送频率受限。' : `Slack 拒绝了通知请求（${response.status}）。`)
}
