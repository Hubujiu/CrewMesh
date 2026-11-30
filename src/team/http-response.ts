import type { OutgoingHttpHeaders, ServerResponse } from 'node:http'

export function json(response: ServerResponse, status: number, body: unknown, headers?: OutgoingHttpHeaders): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}
