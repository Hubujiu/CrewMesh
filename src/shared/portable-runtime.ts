import { copilotAccessModes, maxTurnTimeoutMinutes, runtimeAccessModes } from './assistant.js'
import type { RuntimeOptions } from './assistant.js'
import { choice, str } from './command-validation.js'

export type PortableRuntime = Omit<RuntimeOptions, 'workspaceOverride' | 'workspaceMode'>

export function portableRuntime(runtime: PortableRuntime): PortableRuntime {
  if (!runtime || !['codex', 'copilot', 'pi'].includes(runtime.runtimeId)) throw new Error('所选 Runtime 暂不可用。')
  const access = choice(runtime.access, runtimeAccessModes)
  const { modelId, reasoningEffort, serviceTier, timeoutMinutes, collaborationMode } = runtime
  if (runtime.runtimeId === 'copilot' && (!copilotAccessModes.includes(access) || collaborationMode === 'plan')) throw new Error('Copilot 支持默认协作模式、只读和执行前审批。')
  if (runtime.runtimeId === 'pi' && (access !== 'read-only' || collaborationMode === 'plan')) throw new Error('Pi 当前使用文本对话模式。')
  if (timeoutMinutes !== undefined && (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > maxTurnTimeoutMinutes)) throw new Error('单轮运行时间无效。')
  return { runtimeId: runtime.runtimeId, access, modelId: modelId === undefined ? undefined : str(modelId, '模型', 128, true),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort: str(reasoningEffort, '思考强度', 64, true) }),
    ...(serviceTier === undefined ? {} : { serviceTier: str(serviceTier, '快速模式', 64, true) }),
    timeoutMinutes,
    ...(collaborationMode === undefined ? {} : { collaborationMode: choice(collaborationMode, ['default', 'plan'] as const) }) }
}
