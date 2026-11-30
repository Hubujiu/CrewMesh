import type { Space, WorkspaceView } from '../../shared/workspace'

// Keep the authoritative array intact: unranked and newly visible spaces retain their original order.
export function orderedSpaces(spaces: Space[], order?: WorkspaceView['spaceOrder']): Space[] {
  const rank = new Map(order?.ids.map((id, index) => [id, index]) ?? [])
  return spaces.map((space, index) => ({ space, index })).sort((a, b) =>
    (rank.get(a.space.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.space.id) ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
  ).map(item => item.space)
}
