import type { Snapshot } from '../../shared/application-api'
import { useEffect, useState } from 'react'

const favoritesChanged = 'crewmesh:favorites-changed'

export function useFavorites(snapshot: Snapshot, kind: 'agents' | 'crews' | 'iterations' | 'epics' | 'triage'): [string[], (id: string) => void] {
  const key = kind === 'triage'
    ? `crewmesh:favorites:triage:${JSON.stringify([snapshot.account.server, snapshot.account.current?.id, snapshot.workspace.organizationId])}`
    : `crewmesh:favorites:${snapshot.workspace.organizationId ?? 'local'}:${snapshot.account.current?.id ?? 'anonymous'}:${kind}`
  const read = () => { try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [] } catch { return [] } }
  const [state, setState] = useState<{ key: string; ids: string[] }>(() => ({ key, ids: read() }))
  useEffect(() => {
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === key) setState({ key, ids: read() })
    }
    setState({ key, ids: read() })
    window.addEventListener(favoritesChanged, refresh)
    return () => window.removeEventListener(favoritesChanged, refresh)
  }, [key])
  const ids = state.key === key ? state.ids : []
  function toggle(id: string) {
    const next = ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]
    try {
      localStorage.setItem(key, JSON.stringify(next))
      window.dispatchEvent(new CustomEvent(favoritesChanged, { detail: key }))
    } catch { /* Keep the current session usable if storage is unavailable. */ }
    setState({ key, ids: next })
  }
  return [ids, toggle]
}
