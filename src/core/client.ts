import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { authenticateCoreSocket, coreEndpointFile, CorePeer, coreProtocolVersion } from './protocol.ts'
import type { CoreEndpoint } from './protocol.ts'

type CoreConnection = {
  profile: string
  executable: string
  entry?: string
  cliEntry?: string
  agentCliPath?: string
  env?: NodeJS.ProcessEnv
  handle?: ConstructorParameters<typeof CorePeer>[1]
  event?: ConstructorParameters<typeof CorePeer>[2]
}

class CoreVersionError extends Error {}

async function connect(options: CoreConnection): Promise<CorePeer | undefined> {
  let endpoint: CoreEndpoint
  try { endpoint = JSON.parse(await readFile(join(options.profile, coreEndpointFile), 'utf8')) as CoreEndpoint }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (!Number.isInteger(endpoint?.port) || endpoint.port < 1 || endpoint.port > 65535 ||
      typeof endpoint.secret !== 'string' || !/^[a-f0-9]{64}$/.test(endpoint.secret)) throw new Error('本机核心连接信息无效。')
  const socket = createConnection({ host: '127.0.0.1', port: endpoint.port })
  try { await authenticateCoreSocket(socket, endpoint.secret, false) }
  catch { socket.destroy(); return }
  if (endpoint.version !== coreProtocolVersion) {
    socket.destroy()
    throw new CoreVersionError('本机核心版本不兼容。请关闭正在运行的 CrewMesh 和 CLI 后重试。')
  }
  return new CorePeer(socket, options.handle ?? (() => { throw new Error('客户端不支持此操作。') }), options.event)
}

export async function connectCore(options: CoreConnection): Promise<CorePeer> {
  const existing = await connect(options)
  if (existing) return existing
  await mkdir(options.profile, { recursive: true, mode: 0o700 })
  const env = { ...(options.env ?? process.env), NODE_USE_SYSTEM_CA: '1' }
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_RUN_AS_NODE|CREWMESH_TOKEN|CREWMESH_MACHINE_CODE)$/i.test(key)) delete (env as NodeJS.ProcessEnv)[key]
  }
  let startupError: Error | undefined
  let launched = false
  let nextLaunch = 0
  const until = Date.now() + 30_000
  while (Date.now() < until) {
    const peer = await connect(options)
    if (peer) return peer
    if (startupError) throw startupError
    if (!launched && Date.now() >= nextLaunch) {
      launched = true
      const entry = options.cliEntry ?? options.entry
      if (!entry) throw new Error('CrewMesh CLI 入口不可用。')
      const args = options.cliEntry ? [entry, 'app', 'daemon-service'] : [entry]
      const child = spawn(options.executable, [...args, options.profile, options.agentCliPath ?? ''], {
        stdio: 'ignore', windowsHide: true, detached: true, env,
      })
      child.once('error', error => { startupError = error })
      child.once('exit', code => {
        if (code) startupError = new Error('无法启动本机核心。请确认 CrewMesh 文件完整且 Node.js 版本符合要求。')
        launched = false
        nextLaunch = Date.now() + 250
      })
      child.unref()
    }
    await delay(80)
  }
  throw new Error('等待 CrewMesh 本机核心启动超时。')
}
