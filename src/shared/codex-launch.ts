export const codexParameterOptions = {
  model_reasoning_effort: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  model_verbosity: ['low', 'medium', 'high'],
  model_reasoning_summary: ['auto', 'concise', 'detailed', 'none'],
  personality: ['none', 'friendly', 'pragmatic'],
  plan_mode_reasoning_effort: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  'features.fast_mode': ['true', 'false'],
} as const

type CodexValueSpec = { kind: 'integer'; min: number; max?: number } | { kind: 'text' | 'tier' | 'filenames' }

export const codexValueParameters: Readonly<Record<string, CodexValueSpec>> = {
  service_tier: { kind: 'tier' },
  model_context_window: { kind: 'integer', min: 1 },
  model_auto_compact_token_limit: { kind: 'integer', min: 1 },
  model_post_turn_compact_threshold_percent: { kind: 'integer', min: 0, max: 100 },
  compact_prompt: { kind: 'text' },
  tool_output_token_limit: { kind: 'integer', min: 0 },
  project_doc_max_bytes: { kind: 'integer', min: 0 },
  project_doc_fallback_filenames: { kind: 'filenames' },
}

export const codexParameterKeys = [...Object.keys(codexParameterOptions), ...Object.keys(codexValueParameters)]

export function isCodexParameterKey(key: string): boolean {
  return Object.hasOwn(codexParameterOptions, key) || Object.hasOwn(codexValueParameters, key)
}

export function isAdvancedCodexParameter(key: string): boolean {
  return Object.hasOwn(codexValueParameters, key) || key === 'features.fast_mode' || key === 'plan_mode_reasoning_effort'
}

export interface CodexLaunchParameter { key: string; value: string }
export interface CodexEnvironmentEdit { name: string; value?: string }
export interface CodexRuntimeLaunch { parameters: CodexLaunchParameter[]; environment: Record<string, string> }
export interface CodexRuntimeSettingsView {
  executable?: string
  modelId?: string
  parameters?: CodexLaunchParameter[]
  environment?: string[]
}
export interface CodexRuntimeSettingsInput {
  executable?: string | null
  modelId?: string | null
  parameters?: CodexLaunchParameter[]
  environment?: CodexEnvironmentEdit[]
}
export interface CodexRuntimeTest { ok: boolean; message: string; modelCount?: number }

function parseFilenames(value: string): string[] | undefined {
  if (!value.startsWith('[') || !value.endsWith(']')) return
  const items = value.slice(1, -1).trim()
  const token = /\s*("(?:\\.|[^"\\])*"|'[^']*')\s*(?:,|$)/y
  const filenames: string[] = []
  while (token.lastIndex < items.length) {
    const match = token.exec(items)
    if (!match) return
    if (match[1].startsWith("'")) filenames.push(match[1].slice(1, -1))
    else {
      try { filenames.push(JSON.parse(match[1]) as string) }
      catch { return }
    }
  }
  return filenames
}

function validateCodexValue(key: string, value: string): string {
  const spec = Object.hasOwn(codexValueParameters, key) ? codexValueParameters[key] : undefined
  if (!spec) {
    const options: readonly string[] = codexParameterOptions[key as keyof typeof codexParameterOptions]
    if (options.includes(value)) return value
  } else if (spec.kind === 'integer') {
    const number = Number(value)
    if (/^\d+$/.test(value) && Number.isSafeInteger(number) && number >= spec.min && number <= (spec.max ?? Number.MAX_SAFE_INTEGER)) return String(number)
  } else if (spec.kind === 'tier') {
    if (/^[a-z][a-z0-9_-]{0,63}$/.test(value)) return value
  } else if (spec.kind === 'text') {
    if (value.trim() && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value)) return value
  } else if (value.length <= 4096) {
    const filenames = parseFilenames(value.trim())
    if (!filenames) throw new Error(`参数 ${key} 须使用带引号的文件名数组，例如 ["TEAM NOTES.md"]。`)
    if (filenames.every(name => name.length > 0 && name.length <= 255 &&
      !name.startsWith('.') && name === name.trim() && !/[\x00-\x1f\x7f<>:"/\\|?*]/.test(name))) return JSON.stringify(filenames)
  }
  throw new Error(`Codex 参数 ${key} 的值无效。`)
}

export function codexNativeValue({ key, value }: CodexLaunchParameter): string | number | boolean | string[] {
  const kind = Object.hasOwn(codexValueParameters, key) ? codexValueParameters[key].kind : undefined
  if (kind === 'integer') return Number(value)
  if (kind === 'filenames') return JSON.parse(value) as string[]
  if (key === 'features.fast_mode') return value === 'true'
  return value
}

export function codexNativeArgument(row: CodexLaunchParameter): string {
  return isAdvancedCodexParameter(row.key) ? JSON.stringify(codexNativeValue(row)) : row.value
}

export function validateCodexParameters(input: unknown): CodexLaunchParameter[] {
  if (!Array.isArray(input) || input.length > codexParameterKeys.length) throw new Error('Codex 参数无效。')
  const seen = new Set<string>()
  return Array.from(input, (row: unknown) => {
    if (!row || typeof row !== 'object' || !('key' in row) || typeof row.key !== 'string' || !('value' in row) || typeof row.value !== 'string') {
      throw new Error('请为每个 Codex 参数选择名称和值。')
    }
    const { key, value } = row
    if (!isCodexParameterKey(key)) throw new Error(`当前无法从此处配置 Codex 参数 ${key}。`)
    if (seen.has(key)) throw new Error(`Codex 参数 ${key} 已添加。`)
    seen.add(key)
    return { key, value: validateCodexValue(key, value) }
  })
}

export function validateCodexEnvironment(input: unknown): CodexEnvironmentEdit[] {
  if (!Array.isArray(input) || input.length > 32) throw new Error('最多可配置 32 个环境变量。')
  const seen = new Set<string>()
  return Array.from(input, (row: unknown) => {
    if (!row || typeof row !== 'object' || !('name' in row) || typeof row.name !== 'string' || !/^[a-z_][a-z0-9_]{0,63}$/i.test(row.name)) {
      throw new Error('环境变量名应由英文字母、数字和下划线组成，并以字母或下划线开头。')
    }
    const name = row.name.toUpperCase()
    if (/^(CREWMESH_|OAR_|ELECTRON_|NODE_|LD_|DYLD_|CODEX_APP_SERVER_|XDG_)|^(PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|BASH_ENV|ENV|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|CODEX_HOME|PSMODULEPATH)$/.test(name)) {
      throw new Error('该环境变量由本机进程环境或 CrewMesh 管理。')
    }
    if (seen.has(name)) throw new Error('同一个环境变量只能配置一次。')
    seen.add(name)
    const value = 'value' in row ? row.value : undefined
    if (value !== undefined && (typeof value !== 'string' || value.length > 4096 || value.includes('\0'))) throw new Error('环境变量值无效。')
    return { name, value }
  })
}
