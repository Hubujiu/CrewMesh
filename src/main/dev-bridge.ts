import type { Snapshot } from '../shared/application-api'
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { errorText } from './error-text'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function encodeWsFrame(payload: string, opcode = 0x1): Buffer {
  const data = Buffer.from(payload, 'utf8')
  const len = data.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | opcode
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, data])
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 10 * 1024 * 1024) throw new Error('请求体过大。')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return raw ? JSON.parse(raw) : {}
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

export interface DevBridge {
  broadcast: (snapshot: Snapshot) => void
  close: () => void
}

export function startDevBridge(
  port: number,
  handlers: Map<string, (...args: unknown[]) => unknown>,
  getSnapshot: () => Snapshot,
): DevBridge {
  const host = '127.0.0.1'
  const wsClients = new Set<Duplex>()

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`)
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, clients: wsClients.size })
      return
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      try {
        const body = (await readJsonBody(req)) as { channel?: string; args?: unknown[] }
        const channel = body?.channel
        const handler = typeof channel === 'string' ? handlers.get(channel) : undefined
        if (!handler) {
          sendJson(res, 404, { ok: false, error: `未知的开发桥接通道：${String(channel)}` })
          return
        }
        const args = Array.isArray(body.args) ? body.args : []
        const result = await handler(...args)
        sendJson(res, 200, { ok: true, result: result ?? null })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: errorText(error) })
      }
      return
    }
    sendJson(res, 404, { ok: false, error: 'Not Found' })
  })

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key']
    if (typeof key !== 'string' || (req.url !== '/ws' && req.url !== '/')) {
      socket.destroy()
      return
    }
    const accept = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64')
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n'),
    )
    wsClients.add(socket)
    try {
      socket.write(encodeWsFrame(JSON.stringify({ type: 'snapshot', snapshot: getSnapshot() })))
    } catch {
      wsClients.delete(socket)
    }
    socket.on('data', chunk => {
      if (chunk.length < 2) return
      const opcode = chunk[0] & 0x0f
      if (opcode === 0x8) {
        wsClients.delete(socket)
        socket.end()
      } else if (opcode === 0x9) {
        socket.write(encodeWsFrame('', 0x0a))
      }
    })
    socket.on('close', () => wsClients.delete(socket))
    socket.on('error', () => wsClients.delete(socket))
  })

  server.listen(port, host, () => {
    console.log(`[crewmesh-dev-bridge] listening on http://${host}:${port}`)
  })

  return {
    broadcast(snapshot: Snapshot) {
      if (!wsClients.size) return
      const frame = encodeWsFrame(JSON.stringify({ type: 'snapshot', snapshot }))
      for (const socket of wsClients) {
        if (socket.destroyed || !socket.writable) {
          wsClients.delete(socket)
          continue
        }
        try {
          socket.write(frame)
        } catch {
          wsClients.delete(socket)
        }
      }
    },
    close() {
      for (const socket of wsClients) socket.destroy()
      wsClients.clear()
      server.close()
    },
  }
}
