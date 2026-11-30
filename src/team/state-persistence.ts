export class WorkspacePersistenceError extends Error {}

export interface StatePersistence {
  load(): string | undefined
  save(json: string): void
  close(): void
  healthy?(): boolean
}
