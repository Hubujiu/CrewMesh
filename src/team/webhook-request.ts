import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

const maxClockSkewSeconds = 300

export class WebhookRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function readWebhookBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  if (Number(request.headers['content-length']) > limit) throw new WebhookRequestError(413, 'Webhook 请求过大。')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) {
      request.resume()
      throw new WebhookRequestError(413, 'Webhook 请求过大。')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function authenticateTaskWebhook(secret: string, request: {
  signature: string; timestamp: string; delivery: string; body: Buffer
}) {
  const { signature, timestamp, delivery, body } = request
  const signatureMatch = /^sha256=([a-f0-9]{64})$/.exec(signature)
  const invalid = new WebhookRequestError(401, 'Webhook 签名无效或已过期。')
  if (!signatureMatch || !/^[0-9]{1,12}$/.test(timestamp) || !/^[A-Za-z0-9_-]{1,100}$/.test(delivery) ||
    Math.abs(Math.floor(Date.now() / 1_000) - Number(timestamp)) > maxClockSkewSeconds) throw invalid
  const expected = createHmac('sha256', secret).update(`${timestamp}.${delivery}.`)
    .update(body)
    .digest()
  if (!timingSafeEqual(expected, Buffer.from(signatureMatch[1], 'hex'))) throw invalid
}
