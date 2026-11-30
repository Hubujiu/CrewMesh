export function str(value: unknown, name: string, max: number, required = false): string {
  if (typeof value !== 'string' || value.includes('\0') || value.length > max || (required && !value.trim())) throw new Error(`请检查${name}。`)
  return value.trim()
}

export function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new Error('所选权限或状态无效。')
  return value as T
}
