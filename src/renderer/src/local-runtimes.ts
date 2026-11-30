import type { Snapshot } from '../../shared/application-api'
import { useCallback, useEffect, useState } from 'react'
import { copilotAccessModes } from '../../shared/assistant'
import type { AdditionalRuntimeId, RuntimeId, RuntimeOptions } from '../../shared/assistant'

export type LocalRuntimeId = RuntimeId | AdditionalRuntimeId
export const localRuntimeIds = ['codex', 'copilot', 'pi', 'antigravity'] as const

export function useLocalMachineAlias(snapshot: Snapshot): [string, (value: string) => void] {
  const key = `crewmesh:machine-alias:${snapshot.account.current?.id ?? 'local'}:${snapshot.runtime.machine}`
  const read = useCallback(() => { try { return localStorage.getItem(key) ?? '' } catch { return '' } }, [key])
  const [stored, setStored] = useState(() => ({ key, value: read() }))
  useEffect(() => {
    const refresh = () => setStored({ key, value: read() })
    refresh()
    window.addEventListener(key, refresh)
    return () => window.removeEventListener(key, refresh)
  }, [key, read])
  function save(value: string) {
    const cleaned = value.trim().slice(0, 48)
    try {
      if (cleaned) localStorage.setItem(key, cleaned); else localStorage.removeItem(key)
      window.dispatchEvent(new Event(key))
    } catch { /* retain current session value */ }
    setStored({ key, value: cleaned })
  }
  return [stored.key === key ? stored.value : '', save]
}

export function localRuntime(snapshot: Snapshot, id: LocalRuntimeId) {
  const status = id === 'codex' ? snapshot.codex : id === 'copilot' ? snapshot.copilot : snapshot.additionalRuntimes?.[id]
  const name = { codex: snapshot.runtime.label, copilot: 'GitHub Copilot', pi: 'Pi', antigravity: 'Antigravity' }[id]
  const label = status?.state === 'ready' && id === 'pi' ? '可用 · 文本对话'
    : id === 'antigravity' && status?.executable && status.state !== 'checking' ? '已安装 · 技能可导入'
    : ({ checking: '正在检测', ready: '可用', 'signed-out': '待配置凭据', unavailable: '未检测到', unknown: '待检测' } as const)[status?.state ?? 'unknown']
  return { name, status, label }
}

export function switchRuntime(runtime: RuntimeOptions, runtimeId: RuntimeId): RuntimeOptions {
  if (runtime.runtimeId === runtimeId) return runtime
  const access = runtimeId === 'pi' ? 'read-only'
    : runtimeId === 'copilot' && !copilotAccessModes.includes(runtime.access) ? 'request-approval' : runtime.access
  return { ...runtime, runtimeId, access, modelId: undefined, collaborationMode: undefined }
}
