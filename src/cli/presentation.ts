import type { WindowTheme } from '../shared/appearance.js'
import type { DesktopDeepLink } from '../shared/task-deep-link.js'

type FileFilter = { name: string; extensions: string[] }
export type OpenDialog = { title: string; defaultPath?: string; properties: ('openDirectory' | 'openFile' | 'multiSelections' | 'createDirectory')[]; filters?: FileFilter[] }
export type SaveDialog = { title: string; defaultPath?: string; filters?: FileFilter[] }

export type ApplicationSurface = {
  openDialog(options: OpenDialog): Promise<{ canceled: boolean; filePaths: string[] }>
  saveDialog(options: SaveDialog): Promise<{ canceled: boolean; filePath?: string }>
  openExternal(url: string): Promise<void>
  openPath(path: string): Promise<string>
  showItemInFolder(path: string): Promise<void>
  copyText(text: string): Promise<void>
  setWindowTheme(theme: WindowTheme): Promise<void>
  takeDeepLinks(): Promise<DesktopDeepLink[]>
  queueDeepLink(link: string): Promise<void>
  restart(link?: string): Promise<void>
  resolveSystemProxy(url: string): Promise<string>
  cacheSize(): Promise<number>
  clearCache(): Promise<void>
  isForeground(): Promise<boolean>
  notify(scope: string, body: string): Promise<void>
}

export type SurfaceCall = <K extends keyof ApplicationSurface>(method: K, ...args: Parameters<ApplicationSurface[K]>) => ReturnType<ApplicationSurface[K]>

export const surfaceMethods = new Set<string>([
  'openDialog', 'saveDialog', 'openExternal', 'openPath', 'showItemInFolder', 'copyText',
  'setWindowTheme', 'takeDeepLinks', 'queueDeepLink', 'restart', 'resolveSystemProxy',
  'cacheSize', 'clearCache', 'isForeground', 'notify',
] satisfies (keyof ApplicationSurface)[])

export type ApplicationOpen = {
  server?: string | null
  graphical?: { notifications: boolean; credentialHelper?: { executable: string; appPath?: string; protected: boolean } }
  documents?: string
  downloads?: string
}
