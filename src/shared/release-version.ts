export function releaseVersionParts(version: unknown): number[] | undefined {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return
  const parts = version.split('.').map(Number)
  if (parts.every(Number.isSafeInteger)) return parts
}

export function isNewerRelease(candidate: unknown, current: unknown): boolean {
  const next = releaseVersionParts(candidate), installed = releaseVersionParts(current)
  if (!next || !installed) return false
  const difference = next.findIndex((part, index) => part !== installed[index])
  return difference >= 0 && next[difference] > installed[difference]
}
