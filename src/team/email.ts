export type InviteDelivery = 'accepted' | 'unavailable' | 'uncertain'

type EmailMessage = { key: string; to: string; subject: string; text: string }
export type NotificationEmailSender = (message: EmailMessage) => Promise<InviteDelivery>
interface ResendOptions {
  apiKey?: string
  from?: string
  fetch?: typeof fetch
  timeoutMs?: number
}

// Resend retains idempotency keys for 24 hours. Both bounded attempts use the
// same payload and key; this function never logs provider responses or codes.
function resend(apiKey: string, from: string, options: ResendOptions): NotificationEmailSender {
  const send = options.fetch ?? fetch
  return async ({ key, to, subject, text }) => {
    const body = JSON.stringify({ from, to: [to], subject, text })
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await send('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body, redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
        })
        if (response.ok) return 'accepted'
        if (response.status < 500 && response.status !== 429 && response.status !== 409) return 'uncertain'
      } catch { /* A timeout may follow acceptance; retry with the same key. */ }
    }
    return 'uncertain'
  }
}

export function createNotificationEmailSender(options: ResendOptions = {}): NotificationEmailSender | undefined {
  const apiKey = options.apiKey ?? process.env.CREWMESH_RESEND_API_KEY
  const from = options.from ?? process.env.CREWMESH_NOTIFICATION_FROM
  return apiKey && from ? resend(apiKey, from, options) : undefined
}

export async function deliverInvitation(input: { id: string; email: string; code: string; language?: 'zh-CN' | 'en' }, options: ResendOptions = {}): Promise<InviteDelivery> {
  const apiKey = options.apiKey ?? process.env.CREWMESH_RESEND_API_KEY
  const from = options.from ?? process.env.CREWMESH_INVITE_FROM
  if (!apiKey || !from) return 'unavailable'
  const english = input.language === 'en'
  return resend(apiKey, from, options)({
    key: `organization-invite/${input.id}`, to: input.email,
    subject: english ? 'CrewMesh organization invitation' : 'CrewMesh 组织邀请',
    text: english ? `You have been invited to an CrewMesh organization. Sign in to CrewMesh and enter this invitation code when joining:\n\n${input.code}\n\nThe code can be used once and expires in 7 days.` : `您收到 CrewMesh 组织邀请。请登录 CrewMesh，在加入组织时输入邀请码：\n\n${input.code}\n\n邀请码只能使用一次，7 天后过期。`,
  })
}

