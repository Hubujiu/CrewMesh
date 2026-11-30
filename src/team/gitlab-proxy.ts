import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { connect as connectTLS } from 'node:tls'

export async function fetchGitLabThroughProxy(target: URL, proxyAddress: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) {
  const proxy = new URL(proxyAddress)
  if (target.protocol !== 'https:' || (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') || proxy.pathname !== '/' || proxy.search || proxy.hash) {
    throw new Error('Invalid GitLab proxy address')
  }
  const authority = target.port ? target.host : `${target.host}:443`
  const host = target.hostname.replace(/^\[|\]$/g, '')
  const proxyAuthorization = proxy.username || proxy.password
    ? `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}` : undefined
  proxy.username = ''; proxy.password = ''
  const headers = { Host: authority, ...(proxyAuthorization ? { 'Proxy-Authorization': proxyAuthorization } : {}) }
  const requestProxy = proxy.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise<Response>((resolve, reject) => {
    const tunnel = requestProxy(proxy, { method: 'CONNECT', path: authority, headers, agent: false, signal: init.signal })
    tunnel.once('error', reject)
    tunnel.once('response', response => { response.resume(); reject(new Error('Proxy did not establish a GitLab tunnel')) })
    tunnel.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200 || init.signal.aborted) {
        socket.destroy()
        reject(new Error('Proxy rejected the GitLab tunnel'))
        return
      }
      if (head.length) socket.unshift(head)
      const body = init.body
      const request = httpsRequest(target, {
        method: init.method, signal: init.signal,
        headers: { ...init.headers, 'Accept-Encoding': 'identity', ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }) },
        createConnection: () => connectTLS({ socket, host, servername: isIP(host) ? undefined : host, rejectUnauthorized: true }),
      }, upstream => {
        try {
          const headers = new Headers()
          for (const [name, value] of Object.entries(upstream.headers)) {
            if (Array.isArray(value)) for (const part of value) headers.append(name, part)
            else if (value !== undefined) headers.set(name, value)
          }
          const status = upstream.statusCode ?? 502
          const empty = status === 204 || status === 205 || status === 304
          if (empty) upstream.resume()
          resolve(new Response(empty ? null : Readable.toWeb(upstream) as ReadableStream<Uint8Array>, { status, headers }))
        } catch (error) {
          upstream.destroy()
          reject(error)
        }
      })
      request.once('error', error => { socket.destroy(); reject(error) })
      request.end(body)
    })
    tunnel.end()
  })
}
