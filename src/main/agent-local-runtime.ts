import { agentLocalRuntimeFields, validateAgentRunLimits } from '../shared/agent-local-runtime'
import type { AgentLocalRuntimeField, AgentLocalRuntimeInput, AgentLocalRuntimeSettings, AgentRunLimits } from '../shared/agent-local-runtime'
import type { CodexRuntimeLaunch } from '../shared/codex-launch'
import { validateCodexParameters } from '../shared/codex-launch'
import { codexRuntimeSettingsView, openCodexRuntimeSettings, updateCodexRuntimeSettings } from './codex-launch-settings'
import type { CredentialEncryption, StoredCodexRuntimeSettings } from './codex-launch-settings'

export interface StoredAgentLocalRuntime extends Pick<StoredCodexRuntimeSettings, 'parameters' | 'encryptedEnvironment'> {
  limits?: AgentRunLimits
  inheritance?: Partial<Record<AgentLocalRuntimeField, 'parent' | 'local'>>
}

export function updateAgentLocalRuntime(previous: StoredAgentLocalRuntime | undefined, input: AgentLocalRuntimeInput, encryption?: CredentialEncryption, validateParameters = validateCodexParameters): StoredAgentLocalRuntime {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['parameters', 'environment', 'limits', 'inheritance'].includes(key))) throw new Error('智能体本机设置无效。')
  if (input.inheritance !== undefined && (!input.inheritance || typeof input.inheritance !== 'object' || Array.isArray(input.inheritance) ||
    Object.entries(input.inheritance).some(([key, value]) => !agentLocalRuntimeFields.some(field => field === key) || (value !== 'parent' && value !== 'local')))) {
    throw new Error('继承设置无效。')
  }
  const { parameters, encryptedEnvironment } = updateCodexRuntimeSettings(previous, { parameters: input.parameters, environment: input.environment }, encryption, validateParameters)
  return {
    parameters,
    encryptedEnvironment,
    limits: input.limits === undefined ? previous?.limits : validateAgentRunLimits(input.limits),
    inheritance: input.inheritance === undefined ? previous?.inheritance : { ...previous?.inheritance, ...input.inheritance },
  }
}

export function agentLocalRuntimeView(settings?: StoredAgentLocalRuntime): AgentLocalRuntimeSettings | undefined {
  if (!settings) return
  const view = codexRuntimeSettingsView(settings)!
  return { parameters: view.parameters, environment: view.environment, limits: agentRunLimits(settings) }
}

export function agentRunLimits(settings?: StoredAgentLocalRuntime): AgentRunLimits | undefined {
  try { if (settings?.limits) return validateAgentRunLimits(settings.limits) } catch { /* Older or damaged preferences use machine limits. */ }
}

export function resolveAgentLaunch(machineLaunch: CodexRuntimeLaunch, agentSettings?: StoredAgentLocalRuntime, encryption?: CredentialEncryption, validateParameters = validateCodexParameters): CodexRuntimeLaunch {
  const agent = openCodexRuntimeSettings(agentSettings, encryption, validateParameters)
  const parameters = new Map(machineLaunch.parameters.map(row => [row.key, row]))
  for (const row of agent.parameters) parameters.set(row.key, row)
  return { parameters: Array.from(parameters.values()), environment: { ...machineLaunch.environment, ...agent.environment } }
}
