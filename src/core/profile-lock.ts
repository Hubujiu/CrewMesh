import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// SQLite releases the exclusive lock when the process exits, including after an interrupted migration.
export function takeProfileLock(path: string): DatabaseSync | undefined {
  closeSync(openSync(path, 'a', 0o600))
  const db = new DatabaseSync(path)
  try {
    db.exec('BEGIN EXCLUSIVE')
    return db
  } catch (error) {
    db.close()
    if ((error as { errcode?: number })?.errcode === 5) return
    throw error
  }
}
