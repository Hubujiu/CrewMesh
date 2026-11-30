import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join, parse, resolve, sep } from 'node:path'

export function sameStoragePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

export async function safeStorageDirectory(path: string): Promise<boolean> {
  if (!isAbsolute(path) || !sameStoragePath(resolve(path), path)) return false
  let current = parse(path).root
  try {
    for (const part of path.slice(current.length).split(sep).filter(Boolean)) {
      current = join(current, part)
      const info = await lstat(current)
      if (!info.isDirectory() || info.isSymbolicLink() || !sameStoragePath(resolve(await realpath(current)), current)) return false
    }
    return true
  } catch { return false }
}
