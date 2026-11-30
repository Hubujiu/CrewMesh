import type { CodexFileChange } from './assistant.js'
import { asObject, asString } from './codex-app-server.js'

const maxFiles = 200
const maxPatch = 16_000

function boundedPatches(files: CodexFileChange[]): CodexFileChange[] {
  let remaining = 128_000
  return files.map(file => {
    const diff = file.diff?.slice(0, remaining)
    remaining -= diff?.length ?? 0
    return { ...file, diff: diff || undefined }
  })
}

export function codexItemChanges(value: unknown): CodexFileChange[] {
  if (!Array.isArray(value)) return []
  return boundedPatches(value.slice(0, maxFiles).flatMap(row => {
    const change = asObject(row)
    const kind = asObject(change?.kind)
    const path = asString(change?.path)?.slice(0, 4096)
    if (!path) return []
    const moved = asString(kind?.movePath)?.slice(0, 4096)
    return [{ path: moved || path, previousPath: moved ? path : undefined, diff: asString(change?.diff)?.slice(0, 16_000),
      kind: moved ? 'rename' : kind?.type === 'add' || kind?.type === 'delete' ? kind.type : 'update' }]
  }))
}

function gitPath(raw: string, prefix?: string): string {
  let path = raw.trimEnd()
  if (path.startsWith('"') && path.endsWith('"')) {
    const bytes: number[] = []
    for (const piece of path.slice(1, -1).matchAll(/\\([0-7]{3}|.)|([^\\]+)/gs)) {
      if (piece[2]) bytes.push(...Buffer.from(piece[2]))
      else if (/^[0-7]{3}$/.test(piece[1])) bytes.push(parseInt(piece[1], 8))
      else bytes.push(...Buffer.from(({ t: '\t', n: '\n', r: '\r' } as Record<string, string>)[piece[1]] ?? piece[1]))
    }
    path = Buffer.from(bytes).toString('utf8')
  }
  return prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path
}

export function codexTurnChanges(value: string): CodexFileChange[] {
  return boundedPatches(value.split(/\r?\n(?=diff --git )/).slice(0, maxFiles).flatMap(patch => {
    if (!patch.startsWith('diff --git ')) return []
    const [header, ...lines] = patch.split(/\r?\n/)
    const end = lines.findIndex(line => line.startsWith('@@'))
    const metadata = end < 0 ? lines : lines.slice(0, end)
    const read = (key: string, prefix?: string) => {
      const line = metadata.find(row => row.startsWith(key))
      return line ? gitPath(line.slice(key.length), prefix) : undefined
    }
    const from = read('rename from ')
    const to = read('rename to ')
    const oldPath = read('--- ', 'a/')
    const newPath = read('+++ ', 'b/')
    const binary = header.match(/ ("b\/.+"|b\/.+)$/)?.[1]
    const path = to || (newPath === '/dev/null' ? oldPath : newPath) || (binary && gitPath(binary, 'b/'))
    if (!path || path === '/dev/null') return []
    const kind = from && to ? 'rename' : oldPath === '/dev/null' || metadata.some(line => line.startsWith('new file mode ')) ? 'add'
      : newPath === '/dev/null' || metadata.some(line => line.startsWith('deleted file mode ')) ? 'delete' : 'update'
    return [{ path: path.slice(0, 4096), kind, previousPath: from?.slice(0, 4096), diff: patch.slice(0, maxPatch) }]
  }))
}
