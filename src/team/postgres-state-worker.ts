import { workerData } from 'node:worker_threads'
import type { MessagePort } from 'node:worker_threads'
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import type { PostgresStateReply, PostgresStateRequest } from './postgres-persistence.js'

const { port, connectionString, available } = workerData as { port: MessagePort; connectionString?: string; available: Int32Array }
const passwordFile = process.env.CREWMESH_POSTGRES_PASSWORD_FILE
const client = new Client({ connectionString, password: passwordFile ? readFileSync(passwordFile, 'utf8').trimEnd() : undefined,
  connectionTimeoutMillis: 5000, statement_timeout: 8000, query_timeout: 9000 })
client.on('error', () => { Atomics.store(available, 0, -1) })

let initialized = false
let revision = 0

async function operate(request: PostgresStateRequest): Promise<PostgresStateReply> {
  if (request.operation === 'load') {
    if (!initialized) {
      await client.connect()
      const lock = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(1800730330, 1) AS locked')
      if (!lock.rows[0]?.locked) return { ok: false, message: '已有 CrewMesh 团队服务在使用这个 PostgreSQL 数据库。' }
      const version = await client.query('SHOW server_version_num')
      if (Math.floor(Number(version.rows[0].server_version_num) / 10000) !== 17) {
        return { ok: false, message: 'CrewMesh 工作区需要 PostgreSQL 17。' }
      }
      await client.query('CREATE EXTENSION IF NOT EXISTS vector')
      await client.query(`CREATE TABLE IF NOT EXISTS crewmesh_workspace_state (
        id smallint PRIMARY KEY CHECK (id = 1),
        revision bigint NOT NULL CHECK (revision > 0),
        payload text NOT NULL
      )`)
      initialized = true
    }
    const result = await client.query<{ revision: string; payload: string }>('SELECT revision, payload FROM crewmesh_workspace_state WHERE id = 1')
    revision = Number(result.rows[0]?.revision ?? 0)
    Atomics.store(available, 0, 1)
    return { ok: true, value: result.rows[0]?.payload }
  }
  if (request.operation === 'close') {
    await client.end()
    return { ok: true }
  }
  if (!initialized || Atomics.load(available, 0) < 0) return { ok: false, message: 'PostgreSQL 连接已中断。' }
  const result = revision === 0
    ? await client.query('INSERT INTO crewmesh_workspace_state VALUES (1, 1, $1) ON CONFLICT(id) DO NOTHING', [request.json])
    : await client.query('UPDATE crewmesh_workspace_state SET revision = revision + 1, payload = $1 WHERE id = 1 AND revision = $2', [request.json, revision])
  if (result.rowCount !== 1) return { ok: false, message: '工作区数据库发生并发更新，请重启团队服务。' }
  revision++
  return { ok: true }
}

port.on('message', async ({ request, done }: { request: PostgresStateRequest; done: Int32Array }) => {
  let reply: PostgresStateReply
  try { reply = await operate(request) }
  catch (error) {
    const code = typeof error === 'object' && error && 'code' in error && typeof error.code === 'string' ? ' (' + error.code + ')' : ''
    reply = { ok: false, message: 'PostgreSQL 操作失败' + code + '，请检查数据库连接和权限。' }
  }
  port.postMessage(reply)
  Atomics.store(done, 0, 1)
  Atomics.notify(done, 0)
})
