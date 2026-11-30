import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { AssistantApi, LocalMachineInfo } from '../../shared/application-api'
import type { MachineProxySnapshot } from '../../shared/network-proxy'

type MachineSettingsData = {
  info?: LocalMachineInfo
  proxy?: MachineProxySnapshot
  location?: Awaited<ReturnType<AssistantApi['storageLocation']>>
}

export function useMachineSettingsData(api?: AssistantApi) {
  const [data, setData] = useState<MachineSettingsData>()
  const [requested, setRequested] = useState(false)
  const load = useCallback(() => setRequested(true), [])
  useEffect(() => {
    if (!api || !requested) return
    let active = true
    void Promise.all([
      api.localMachineInfo().catch(() => undefined),
      api.machineProxySettings?.().catch(() => undefined),
      api.storageLocation().catch(() => undefined),
    ]).then(([info, proxy, location]) => {
      if (active) setData({ info, proxy, location })
    })
    return () => { active = false }
  }, [api, requested])
  const update = useCallback((value: Partial<MachineSettingsData>) => {
    setData(current => ({ ...current, ...value }))
  }, [])
  return { data, update, load }
}

export const MachineSettingsDataContext = createContext<ReturnType<typeof useMachineSettingsData> | null>(null)

export function useMachineSettings() {
  const context = useContext(MachineSettingsDataContext)
  if (!context) throw new Error('Machine settings context is missing.')
  const { load } = context
  useEffect(load, [load])
  return context
}
