import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { SkillSupportFile } from './ecosystem.js'
import { formatSkillMarkdown, validateSupportFiles } from './skill-package.js'
import { sharedSkillInstructions } from './space-skills.js'
import type { SharedRunSkill } from './space-skills.js'

export async function stageSharedSkill(root: string, skill: SharedRunSkill, supportFiles: readonly SkillSupportFile[]): Promise<string> {
  if ((skill.fileCount ?? 1) !== supportFiles.length + 1) throw new Error('共享技能文件不完整。')
  const main = formatSkillMarkdown(skill)
  const files = validateSupportFiles(supportFiles, Buffer.byteLength(main, 'utf8'))
  const directory = await mkdtemp(join(root, 'skill-'))
  await writeFile(join(directory, 'SKILL.md'), main, { flag: 'wx', mode: 0o600 })
  for (const { path, bytes } of files) {
    const destination = join(directory, ...path.split('/'))
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
    await writeFile(destination, bytes, { flag: 'wx', mode: 0o600 })
  }
  return `${sharedSkillInstructions(skill)}\n\n此技能的参考文件目录（绝对路径）：${JSON.stringify(directory)}。按需读取其中的辅助文件。`
}
