export function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1_200)
}
