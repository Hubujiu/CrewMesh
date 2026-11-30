import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import type { Interface } from 'node:readline/promises'
import { parseInvitationLink } from '../shared/invitation-link'
import { parseWorkspaceDeepLink } from '../shared/task-deep-link'
import type { DesktopDeepLink } from '../shared/task-deep-link'
import type { ApplicationSurface } from './presentation'

function openWithSystem(value: string, reveal = false) {
  const command = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')
    : process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open'
  const args = reveal ? process.platform === 'win32' ? ['/select,', value]
    : process.platform === 'darwin' ? ['-R', value] : [dirname(value)] : [value]
  return new Promise<void>((done, reject) => {
    const child = spawn(command, args, { windowsHide: true, detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); done() })
  })
}

function clipboard(text: string) {
  const windows = process.platform === 'win32'
  const command = windows ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'clip.exe')
    : process.platform === 'darwin' ? 'pbcopy' : process.env.WAYLAND_DISPLAY ? 'wl-copy' : 'xclip'
  const args = command === 'xclip' ? ['-selection', 'clipboard'] : []
  return new Promise<void>((done, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
    child.stdin.on('error', reject)
    child.once('error', reject)
    child.once('close', code => code === 0 ? done() : reject(new Error('无法写入系统剪贴板。')))
    child.stdin.end(windows ? Buffer.from('\ufeff' + text, 'utf16le') : text)
  })
}

export function terminalSurface(reader?: Interface, paths?: string[]) {
  let restart = false
  let selection = paths
  const links: DesktopDeepLink[] = []

  async function choose(title: string, fallback?: string) {
    if (selection) {
      const result = selection
      selection = undefined
      return result.map(path => resolve(path))
    }
    if (!reader) throw new Error('Pass --paths with a JSON array of paths, or use app shell.')
    const prompt = fallback ? `${title} [${fallback}] (blank cancels)` : `${title} (path or JSON array, blank cancels)`
    const answer = (await reader.question(prompt + '\n> ')).trim()
    if (!answer) return []
    if (!answer.startsWith('[')) return [resolve(answer)]
    const list: unknown = JSON.parse(answer)
    if (!Array.isArray(list) || list.some(path => typeof path !== 'string' || !path)) throw new Error('Expected an array of paths.')
    return list.map(path => resolve(path))
  }

  const surface: ApplicationSurface = {
    async openDialog(options) {
      const filePaths = await choose(options.title, options.defaultPath)
      if (filePaths.length > 1 && !options.properties.includes('multiSelections')) throw new Error('Choose one path.')
      return { canceled: !filePaths.length, filePaths }
    },
    async saveDialog(options) {
      const paths = await choose(options.title, options.defaultPath)
      if (paths.length > 1) throw new Error('Choose one output path.')
      return { canceled: !paths.length, filePath: paths[0] }
    },
    openExternal: openWithSystem,
    async openPath(path) { await openWithSystem(path); return '' },
    async showItemInFolder(path) { await openWithSystem(path, true) },
    copyText: clipboard,
    async setWindowTheme() {},
    async takeDeepLinks() { return links.splice(0) },
    async queueDeepLink(value) {
      const link = parseWorkspaceDeepLink(value) ?? parseInvitationLink(value)
      if (link) links.push(link)
    },
    async restart(link) {
      restart = true
      if (link) await surface.queueDeepLink(link)
    },
    async resolveSystemProxy() { return '' },
    async cacheSize() { return 0 },
    async clearCache() { throw new Error('此操作需要打开桌面端。') },
    async isForeground() { return true },
    async notify() { throw new Error('此操作需要打开桌面端。') },
  }
  return { surface, takeRestart() { const result = restart; restart = false; return result } }
}
