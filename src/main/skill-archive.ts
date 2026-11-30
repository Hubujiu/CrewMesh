import { fromBuffer, type Entry } from 'yauzl'
import { maxSkillBytes, parseSkillMarkdown, type SpaceSkillInput } from '../shared/ecosystem'
import { encodeSupportFile, maxPackageBytes, maxPackageFiles, maxSupportFileBytes, validatePackagePath, validateSupportFiles } from '../shared/skill-package'

export const maxSkillArchiveBytes = 1024 * 1024

/** Inspect a single skill folder without extracting files or executing content. */
export async function parseSkillArchive(data: Uint8Array): Promise<SpaceSkillInput> {
  if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > maxSkillArchiveBytes) throw new Error('ZIP 文件最大为 1 MB。')
  return new Promise((resolve, reject) => {
    fromBuffer(Buffer.from(data), { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) { reject(new Error('无法读取 ZIP 文件。')); return }
      const files: Entry[] = []; let count = 0; let expanded = 0; let failed = false
      const fail = (message: string) => { if (!failed) { failed = true; zip.close(); reject(new Error(message)) } }
      zip.on('error', () => fail('ZIP 文件无效或已损坏。'))
      zip.on('entry', entry => {
        try {
          const directory = entry.fileName.endsWith('/')
          validatePackagePath(directory ? entry.fileName.slice(0, -1) : entry.fileName)
          const unixType = (entry.externalFileAttributes >>> 16) & 0o170000
          if (++count > maxPackageFiles || (unixType !== 0 && unixType !== 0o100000 && unixType !== 0o040000) || (entry.generalPurposeBitFlag & 1)) throw new Error('ZIP 包含不安全或过多的文件。')
          expanded += entry.uncompressedSize
          if (expanded > maxPackageBytes || entry.compressedSize > maxSkillArchiveBytes || (!directory && entry.uncompressedSize > maxSupportFileBytes)) throw new Error('ZIP 解压大小超过限制。')
          if (!directory) files.push(entry)
          zip.readEntry()
        } catch (reason) { fail(reason instanceof Error ? reason.message : 'ZIP 文件无效。') }
      })
      zip.on('end', () => { void (async () => {
        const mains = files.filter(entry => entry.fileName.split('/').at(-1)?.toLowerCase() === 'skill.md')
        if (mains.length !== 1 || mains[0].fileName.split('/').length > 2 || mains[0].fileName.split('/').at(-1) !== 'SKILL.md' || mains[0].uncompressedSize > maxSkillBytes) throw new Error('ZIP 必须包含且仅包含一个根目录或一层目录的 16 KB SKILL.md。')
        const main = mains[0]; const prefix = main.fileName.slice(0, -'SKILL.md'.length)
        if (files.some(entry => !entry.fileName.startsWith(prefix))) throw new Error('ZIP 文件必须位于同一个技能目录。')
        const read = (entry: Entry) => new Promise<Buffer>((done, rejectRead) => {
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) { rejectRead(new Error('无法读取技能文件。')); return }
            const chunks: Buffer[] = []; let size = 0
            stream.on('data', (chunk: Buffer) => { size += chunk.length; if (size > maxSupportFileBytes) { stream.destroy(); rejectRead(new Error('技能文件超过 1 MB。')) } else chunks.push(chunk) })
            stream.on('error', () => rejectRead(new Error('技能文件无法解压。')))
            stream.on('end', () => done(Buffer.concat(chunks)))
          })
        })
        const mainBytes = await read(main)
        if (mainBytes.length > maxSkillBytes) throw new Error('SKILL.md 超过 16 KB。')
        const parsed = parseSkillMarkdown(new TextDecoder('utf-8', { fatal: true }).decode(mainBytes))
        const supportFiles = []
        for (const entry of files) if (entry !== main) supportFiles.push(encodeSupportFile(entry.fileName.slice(prefix.length), await read(entry)))
        validateSupportFiles(supportFiles, mainBytes.length)
        zip.close(); resolve({ ...parsed, supportFiles })
      })().catch(reason => fail(reason instanceof Error ? reason.message : 'ZIP 文件无效。')) })
      zip.readEntry()
    })
  })
}
