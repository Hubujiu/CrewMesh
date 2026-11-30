import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import type { UiLanguage } from '../shared/ui-language'

/** Read-only validation. Callers must first authorize the exact selected path. */
export async function findGitRoot(cwd: string, language?: UiLanguage): Promise<string> {
  const english = language === 'en'
  let selected: string
  try {
    selected = await realpath(cwd)
    if (!(await stat(selected)).isDirectory()) throw new Error()
  } catch { throw new Error(english ? 'The selected folder is missing or inaccessible.' : '所选目录不存在或无法访问。') }
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG(?:_.*)?|CEILING_DIRECTORIES)$/i.test(key)) delete env[key]
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
  let output: string
  try {
    const result = await promisify(execFile)('git', ['-C', selected, 'rev-parse', '--show-toplevel'], { timeout: 10000, windowsHide: true, maxBuffer: 64 * 1024, env })
    output = result.stdout.trim()
    if (!output || !isAbsolute(output)) throw new Error()
  } catch {
    throw new Error(english ? 'Could not find a Git working tree. Choose a folder in a repository and check that Git is installed.' : '无法识别 Git 工作区。请选择包含工作树的目录，并确认本机已安装 Git。')
  }
  let root: string
  try { root = await realpath(output) } catch { throw new Error(english ? 'The repository root is inaccessible.' : 'Git 仓库根目录无法访问。') }
  const inside = relative(root, selected)
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(english ? 'The repository root returned by Git does not contain the selected folder.' : 'Git 返回的仓库根目录与所选目录不匹配。')
  }
  return root
}
