import { createServer } from 'node:http'

// OpenAI-compatible loopback-only endpoint; callers can inspect each request.
export async function startPiModelServer(reply) {
  const requests = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') { response.writeHead(404).end(); return }
    const input = JSON.parse(body)
    requests.push(input)
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const result = reply?.(input) ?? { chunks: [{ content: 'fixture ' }, { content: 'answer' }] }
    for (const delta of result.chunks) response.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 0, model: 'fixture', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`)
    response.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 0, model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: result.finishReason ?? 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } })}\n\n`)
    response.end('data: [DONE]\n\n')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  return { baseUrl, requests, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
export function piFixtureModels(baseUrl) {
  return { providers: { 'crewmesh-test': { baseUrl, api: 'openai-completions', apiKey: 'test-key', models: [{ id: 'fixture' }] } } }
}
