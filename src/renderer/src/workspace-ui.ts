import { useRef, useState } from 'react'

export const organizationRoles = { owner: '所有者', admin: '管理员', member: '成员', guest: '访客' } as const
export const spaceRoles = { admin: '空间管理员', member: '空间成员', guest: '空间访客' } as const
export const visibilityLabels = { public: '公开', private: '私有' } as const

export function formatError(error: unknown) {
  return String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': Error: /, '')
}

export function formatStorageBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MiB`
  return `${(value / 1024 ** 3).toFixed(1)} GiB`
}

export function useWorkspaceAction() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)

  async function run(action: () => Promise<unknown>) {
    if (running.current) return
    running.current = true
    setPending(true)
    setError('')
    try { await action() }
    catch (error) { setError(formatError(error)) }
    finally {
      running.current = false
      setPending(false)
    }
  }
  return { pending, error, run, clearError: () => setError('') }
}

export function isWebUrl(value: string): boolean {
  try { return ['https:', 'http:'].includes(new URL(value).protocol) }
  catch { return false }
}
