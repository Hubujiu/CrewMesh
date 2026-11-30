import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useState } from 'react'
import { profileAvatarPrefix } from '../../shared/profile-avatar'
import './profile.css'

type Person = { id: string; name: string; avatarRevision?: string }
let scope = ''
let epoch = 0
const images = new Map<string, string>()
const pending = new Map<string, Promise<string>>()
const limit = 128
const scopes = new WeakMap<Snapshot, string>()
function snapshotScope(snapshot: Snapshot) {
  const cached = scopes.get(snapshot)
  if (cached) return cached
  const value = JSON.stringify([snapshot.account.server ?? 'local', snapshot.account.current?.id ?? '', snapshot.workspace.organizationId ?? '', snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)?.role, snapshot.workspace.spaces.map(item => [item.id, item.role]).sort(([a], [b]) => String(a).localeCompare(String(b))), snapshot.workspace.members.map(item => item.id).sort()])
  scopes.set(snapshot, value)
  return value
}

export function AccountAvatar({ api, snapshot, person, size = 36 }: { api: AssistantApi; snapshot: Snapshot; person: Person; size?: number }) {
  const nextScope = snapshotScope(snapshot)
  const key = JSON.stringify([nextScope, person.id, person.avatarRevision ?? ''])
  const [loaded, setLoaded] = useState<{ scope: string; key: string; image: string }>()
  useEffect(() => {
    let current = true
    if (scope !== nextScope) { scope = nextScope; epoch++; images.clear(); pending.clear() }
    if (!snapshot.workspace.supportsProfileAvatars || !person.avatarRevision || !snapshot.account.current?.id) return
    const cached = images.get(key)
    if (cached) { setLoaded({ scope: nextScope, key, image: cached }); return }
    const requestEpoch = epoch
    let request = pending.get(key)
    if (!request) {
      request = api.workspaceCommand({ type: 'profile.avatar.get', accountId: person.id, revision: person.avatarRevision }).then(result => {
        const image = result.profileAvatar
        if (!image?.startsWith(profileAvatarPrefix)) throw new Error('头像不可用。')
        if (epoch === requestEpoch && scope === nextScope) {
          images.delete(key); images.set(key, image)
          while (images.size > limit) images.delete(images.keys().next().value!)
        }
        return image
      }).finally(() => { if (epoch === requestEpoch && pending.get(key) === request) pending.delete(key) })
      if (pending.size < limit) pending.set(key, request)
    }
    void request.then(image => { if (current && epoch === requestEpoch) setLoaded({ scope: nextScope, key, image }) }).catch(() => undefined)
    return () => { current = false }
  }, [api, nextScope, key, person.id, person.avatarRevision, snapshot.account.current?.id, snapshot.workspace.supportsProfileAvatars])
  const image = loaded?.scope === nextScope && loaded.key === key && person.avatarRevision ? loaded.image : undefined
  return <span className="profile-avatar" style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * .42)) }} aria-hidden="true">
    {image ? <img src={image} alt="" /> : (Array.from(person.name.trim())[0] || '?').toUpperCase()}
  </span>
}
