import type { CodexLaunchParameter } from './codex-launch.js'

export const copilotNpmInstall = 'npm install -g @github/copilot'
export const copilotWingetInstall = 'winget install GitHub.Copilot'
export const copilotInstallGuide = 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli'

export const copilotParameterOptions = {
  'log-level': ['default', 'none', 'error', 'warning', 'info', 'debug', 'all'],
  'no-color': ['true', 'false'],
} as const

export function validateCopilotParameters(input: unknown): CodexLaunchParameter[] {
  if (!Array.isArray(input) || input.length > Object.keys(copilotParameterOptions).length) throw new Error('Copilot 启动参数无效。')
  const seen = new Set<string>()
  return input.map((row: unknown) => {
    if (!row || typeof row !== 'object' || !('key' in row) || typeof row.key !== 'string' || !('value' in row) || typeof row.value !== 'string') throw new Error('请为每个 Copilot 参数选择名称和值。')
    const { key, value } = row
    const options = Object.hasOwn(copilotParameterOptions, key) ? copilotParameterOptions[key as keyof typeof copilotParameterOptions] as readonly string[] : []
    if (!options.includes(value) || seen.has(key)) throw new Error('Copilot 参数值无效，或同一个参数已添加。')
    seen.add(key)
    return { key, value }
  })
}

export function parseCopilotParameter(line: string): CodexLaunchParameter[] {
  const row = /^(?:--)?([a-z-]+)(?:\s*(?:=\s*|\s+)(?:"([^"]*)"|'([^']*)'|(\S+)))?$/.exec(line.trim())
  if (!row) throw new Error('请按每行一个 Copilot 参数填写。')
  return validateCopilotParameters([{ key: row[1], value: row[2] ?? row[3] ?? row[4] ?? (row[1] === 'no-color' ? 'true' : '') }])
}
