import { stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import spawn from 'cross-spawn'
import type { CodexStatus } from '../shared/assistant'

export interface AntigravityInstallation { executable: string; version: string }

// Version output alone is just a number, so also verify distinctive CLI flags.
function probe(executable: string, arg: string): Promise<string | undefined> {
  return new Promise(resolve => {
    const child = spawn(executable, [arg], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|CREWMESH_)/i.test(key))) })
    let output = '', done = false
    const finish = (value?: string) => { if (done) return; done = true; clearTimeout(timer); resolve(value) }
    const timer = setTimeout(() => { child.kill(); finish() }, 3500)
    const collect = (chunk: Buffer) => { output += chunk.toString('utf8'); if (output.length > 32_768) { child.kill(); finish() } }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.once('error', () => finish())
    child.once('close', code => finish(code === 0 ? output : undefined))
  })
}

export async function validateAntigravityExecutable(path: string): Promise<AntigravityInstallation> {
  if (!isAbsolute(path) || path.length > 32_767 || path !== path.trim() || /[\0\r\n"]/.test(path) ||
      (process.platform === 'win32' && !/\.(?:exe|cmd|bat)$/i.test(path)) || !(await stat(path).catch(() => null))?.isFile()) {
    throw new Error('请选择 Antigravity CLI 程序的绝对路径。')
  }
  const versionOutput = await probe(path, '--version')
  const version = /^(?:agy\s+)?v?(\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?)\s*$/i.exec(versionOutput ?? '')?.[1]
  const help = version ? await probe(path, '--help') : undefined
  if (!version || !help || !/--input-format\b/.test(help) || !/--output-format\b/.test(help) || !/--dangerously-skip-permissions\b/.test(help) || !/\bagy(?:\.exe)?\b/i.test(help)) {
    throw new Error('所选程序未返回可识别的 Antigravity CLI 信息。')
  }
  return { executable: path, version }
}

async function findAntigravity(executable?: string): Promise<AntigravityInstallation | undefined> {
  if (executable) return validateAntigravityExecutable(executable)
  const files = process.platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy.bat'] : ['agy']
  const paths = [...new Set((process.env.PATH ?? '').split(delimiter).filter(isAbsolute))].slice(0, 100)
  const defaultPath = process.platform === 'win32' && process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')] : []
  for (const candidate of [...new Set([...defaultPath, ...paths.flatMap(folder => files.map(file => join(folder, file)))])]) {
    if (!(await stat(candidate).catch(() => null))?.isFile()) continue
    const installation = await validateAntigravityExecutable(candidate).catch(() => undefined)
    if (installation) return installation
  }
}

export async function detectAntigravity(_cwd: string, executable?: string): Promise<{ status: CodexStatus; installation?: AntigravityInstallation }> {
  try {
    const installation = await findAntigravity(executable)
    if (!installation) return { status: { state: 'unavailable', detail: '未检测到 Antigravity CLI。安装后重新检测。' } }
    return { installation, status: { ...installation, state: 'unknown', detail: '已检测到 Antigravity CLI。运行会话所需的权限隔离仍待适配。' } }
  } catch (error) {
    return { status: { state: 'unknown', detail: error instanceof Error ? error.message.slice(0, 320) : 'Antigravity CLI 检测失败。' } }
  }
}

