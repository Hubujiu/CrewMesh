import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import spawn from 'cross-spawn'

export async function validateCodexExecutable(command: string): Promise<void> {
  if (!isAbsolute(command) || command.includes('\0') || !(await stat(command).catch(() => null))?.isFile()) throw new Error('请选择有效的 Codex CLI 绝对文件路径。')
  await new Promise<void>((resolve, reject) => {
    const env = { ...process.env }
    delete env.CREWMESH_MACHINE_CODE
    const child = spawn(command, ['--version'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => { child.kill(); finish(new Error('Codex CLI 版本检测超时。')) }, 8_000)
    const collect = (chunk: Buffer) => { output = (output + chunk.toString()).slice(0, 4096) }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.on('error', () => finish(new Error('无法运行所选 Codex CLI。')))
    child.on('close', code => finish(code === 0 && /\bcodex(?:-cli)?\s+\d/i.test(output) ? undefined : new Error('所选文件不是有效的 Codex CLI。')))
  })
}

