import { validateCodexEnvironment, validateCodexParameters } from '../shared/codex-launch'
import type { CodexLaunchParameter, CodexRuntimeLaunch, CodexRuntimeSettingsInput, CodexRuntimeSettingsView } from '../shared/codex-launch'

export interface CredentialEncryption {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

export interface StoredCodexRuntimeSettings {
  executable?: string
  modelId?: string
  parameters?: CodexLaunchParameter[]
  encryptedEnvironment?: { name: string; credential: string }[]
}

export function codexRuntimeSettingsView(settings?: StoredCodexRuntimeSettings): CodexRuntimeSettingsView | undefined {
  if (!settings) return
  return {
    executable: settings.executable,
    modelId: settings.modelId,
    parameters: Array.isArray(settings.parameters) ? settings.parameters.filter(row => row && typeof row.key === 'string' && typeof row.value === 'string')
      .map(({ key, value }) => ({ key, value })) : undefined,
    environment: Array.isArray(settings.encryptedEnvironment) ? settings.encryptedEnvironment.flatMap(row => row && typeof row.name === 'string' ? [row.name] : []) : undefined,
  }
}

export function updateCodexRuntimeSettings(previous: StoredCodexRuntimeSettings | undefined, input: CodexRuntimeSettingsInput,
  encryption?: CredentialEncryption, validateParameters = validateCodexParameters): StoredCodexRuntimeSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['executable', 'modelId', 'parameters', 'environment'].includes(key))) {
    throw new Error('Codex 设置无效。')
  }
  const executable = input.executable === undefined ? previous?.executable : input.executable ?? undefined
  const modelId = input.modelId === undefined ? previous?.modelId : input.modelId ?? undefined
  if (executable !== undefined && (typeof executable !== 'string' || !executable.trim() || executable !== executable.trim())) throw new Error('请选择有效的 Codex CLI 绝对文件路径。')
  if (modelId !== undefined && (typeof modelId !== 'string' || !modelId.trim() || modelId.length > 128 || modelId.includes('\0'))) throw new Error('所选模型无效。')
  const parameters = input.parameters === undefined ? previous?.parameters : validateParameters(input.parameters)
  let encryptedEnvironment = previous?.encryptedEnvironment
  if (input.environment !== undefined) {
    const rows = previous?.encryptedEnvironment
    const credentials = new Map(Array.isArray(rows) ? rows.filter(row => row && typeof row.name === 'string').map(row => [row.name, row.credential]) : [])
    encryptedEnvironment = validateCodexEnvironment(input.environment).map(({ name, value }) => {
      if (value === undefined) {
        const credential = credentials.get(name)
        if (!credential) throw new Error('请输入新环境变量的值。')
        return { name, credential }
      }
      if (!encryption?.isEncryptionAvailable()) throw new Error('本机系统凭据加密不可用。')
      try { return { name, credential: encryption.encryptString(value).toString('base64') } }
      catch { throw new Error('无法保护环境变量值。') }
    })
  }
  return { executable, modelId: modelId?.trim(), parameters, encryptedEnvironment }
}

export function openCodexRuntimeSettings(settings?: StoredCodexRuntimeSettings, encryption?: CredentialEncryption, validateParameters = validateCodexParameters): CodexRuntimeLaunch {
  const parameters = validateParameters(settings?.parameters ?? [])
  const rows = settings?.encryptedEnvironment ?? []
  try {
    const names = validateCodexEnvironment(rows.map(({ name }) => ({ name })))
    if (rows.length && !encryption?.isEncryptionAvailable()) throw new Error()
    const environment = Object.fromEntries(rows.map(({ credential }, index) => {
      if (typeof credential !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(credential) || credential.length > 32768) throw new Error()
      return [names[index].name, encryption!.decryptString(Buffer.from(credential, 'base64'))]
    }))
    validateCodexEnvironment(Object.entries(environment).map(([name, value]) => ({ name, value })))
    return { parameters, environment }
  } catch { throw new Error('无法读取受保护的 Codex 环境变量，请替换或移除相关条目。') }
}
