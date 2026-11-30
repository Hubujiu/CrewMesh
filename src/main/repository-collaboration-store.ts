import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AgentIdentity, RepositoryTranscriptMessage } from '../shared/assistant'
import type {
  RepositoryCheckpoint, RepositoryCheckResult, RepositoryIntent, RepositoryMessage, RepositorySession,
} from '../shared/repository-collaboration'
import type { RepositoryActivity, RepositoryDirectory } from './repository-git'

export interface RepositoryMember {
  id: string
  scope: string
  repository: string
  directory: RepositoryDirectory
  base: string
  targetDirectory: string
  target: string
  dependsOn?: RepositoryCheckpoint
  title: string
  agent?: AgentIdentity
  task?: string
  runtime: RepositorySession['runtime']
  native?: string
  adapter?: string
  updatedAt: number
  initial: RepositoryActivity['changes']
  intents: RepositoryIntent[]
  intentAt?: number
  autoDeliver?: boolean
}

type SendMessage = { to: string; requestId: string; text: string; replyTo?: string; findingId?: string }
type MessageRow = Omit<RepositoryMessage, 'replyTo' | 'findingId' | 'agreement' | 'agent'> & { replyTo: string | null; findingId: string | null; agreement: string | null; agent: string | null }

function message({ replyTo, findingId, agreement, agent, ...row }: MessageRow): RepositoryMessage {
  return { ...row, replyTo: replyTo ?? undefined, findingId: findingId ?? undefined, agreement: agreement ?? undefined,
    agent: agent ? JSON.parse(agent) as AgentIdentity : undefined }
}

export class RepositoryCollaborationStore {
  private database?: DatabaseSync

  constructor(private readonly file: string) {}

  private get db() {
    if (this.database) return this.database
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new DatabaseSync(this.file)
    try {
      db.exec(`PRAGMA busy_timeout=5000;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS collaboration_members (
          id TEXT PRIMARY KEY, scope TEXT NOT NULL, repository TEXT NOT NULL, data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS collaboration_members_group ON collaboration_members(scope, repository);
        CREATE TABLE IF NOT EXISTS collaboration_messages (
          cursor INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, sender TEXT NOT NULL,
          recipient TEXT NOT NULL, request TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued',
          created INTEGER NOT NULL, reply_to TEXT, finding_id TEXT, agreement TEXT, agent TEXT, UNIQUE (sender, request)
        );
        CREATE INDEX IF NOT EXISTS collaboration_inbox ON collaboration_messages(recipient, cursor);
        CREATE INDEX IF NOT EXISTS collaboration_outbox ON collaboration_messages(sender, cursor);
        CREATE TABLE IF NOT EXISTS collaboration_checks (
          id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, data TEXT NOT NULL, versions TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS collaboration_checks_session ON collaboration_checks(session, id);`)
      db.exec('BEGIN IMMEDIATE')
      if (!db.prepare('PRAGMA table_info(collaboration_messages)').all().some(column => column.name === 'agent')) {
        db.exec('ALTER TABLE collaboration_messages ADD COLUMN agent TEXT')
      }
      db.exec('COMMIT')
    } catch (error) { db.close(); throw error }
    return this.database = db
  }

  close() { this.database?.close(); this.database = undefined }

  member(id: string) {
    const row = this.db.prepare('SELECT data FROM collaboration_members WHERE id = ?').get(id)
    return row ? JSON.parse(String(row.data)) as RepositoryMember : undefined
  }

  members(scope: string, repository: string) {
    return this.db.prepare('SELECT data FROM collaboration_members WHERE scope = ? AND repository = ?').all(scope, repository)
      .map(row => JSON.parse(String(row.data)) as RepositoryMember)
  }

  put(member: RepositoryMember) {
    this.db.prepare(`INSERT INTO collaboration_members(id, scope, repository, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET scope=excluded.scope, repository=excluded.repository, data=excluded.data`)
      .run(member.id, member.scope, member.repository, JSON.stringify(member))
  }

  private selection = `SELECT id, cursor, sender AS "from", recipient AS "to", body AS text, created AS createdAt, state,
    reply_to AS replyTo, finding_id AS findingId, agreement, agent FROM collaboration_messages`

  private transaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = write(); this.db.exec('COMMIT'); return result }
    catch (error) { this.db.exec('ROLLBACK'); throw error }
  }

  send(from: string, input: SendMessage, agent?: AgentIdentity) {
    return this.transaction(() => {
      const { to, text, requestId, replyTo, findingId } = input
      const prior = this.db.prepare(`${this.selection} WHERE sender=? AND request=?`).get(from, requestId) as MessageRow | undefined
      if (prior) {
        if (prior.to !== to || prior.text !== text || prior.replyTo !== (replyTo ?? null) || prior.findingId !== (findingId ?? null)) {
          throw new Error('This request ID already belongs to a different message.')
        }
        return { message: message(prior), inserted: false }
      }
      if (replyTo && !this.db.prepare('SELECT id FROM collaboration_messages WHERE id=? AND recipient=? AND sender=?').get(replyTo, from, to)) {
        throw new Error('The reply target is not in this conversation’s inbox.')
      }
      const id = randomUUID(), createdAt = Date.now()
      const { lastInsertRowid } = this.db.prepare(`INSERT INTO collaboration_messages(id,sender,recipient,request,body,created,reply_to,finding_id,agent)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(id, from, to, requestId, text, createdAt, replyTo ?? null, findingId ?? null, agent ? JSON.stringify(agent) : null)
      if (replyTo) this.db.prepare("UPDATE collaboration_messages SET state='replied' WHERE id=?").run(replyTo)
      return { message: { id, cursor: Number(lastInsertRowid), from, to, text, createdAt, state: 'queued', replyTo, findingId, agent } as RepositoryMessage, inserted: true }
    })
  }

  pending(id: string, limit = 5) {
    return (this.db.prepare(`${this.selection} WHERE recipient=? AND state='queued' ORDER BY cursor LIMIT ?`).all(id, limit) as unknown as MessageRow[]).map(message)
  }

  claim(id: string, messages: RepositoryMessage[]) {
    return this.transaction(() => {
      const claim = this.db.prepare("UPDATE collaboration_messages SET state='unconfirmed' WHERE id=? AND recipient=? AND state='queued'")
      return messages.filter(item => claim.run(item.id, id).changes === 1)
    })
  }

  delivered(id: string, messages: RepositoryMessage[]) {
    this.transaction(() => {
      const delivered = this.db.prepare("UPDATE collaboration_messages SET state='delivered' WHERE id=? AND recipient=? AND state IN ('queued','unconfirmed')")
      for (const item of messages) delivered.run(item.id, id)
    })
  }

  inbox(id: string, cursor: number, allowed: Set<string>) {
    // Cursor is global and monotonic. Filter before LIMIT so revoked or archived peers cannot hide newer messages.
    const peers = [...allowed]
    if (!peers.length) return { messages: [], cursor }
    const rows = this.db.prepare(`${this.selection} WHERE recipient=? AND cursor>? AND sender IN (${peers.map(() => '?').join(',')}) ORDER BY cursor LIMIT 50`)
      .all(id, cursor, ...peers) as unknown as MessageRow[]
    const messages = rows.map(row => message({ ...row, state: row.state === 'queued' || row.state === 'unconfirmed' ? 'delivered' : row.state }))
    this.delivered(id, messages)
    return { messages, cursor: messages.at(-1)?.cursor ?? cursor }
  }

  acknowledge(recipient: string, id: string, agreement: string | undefined, allowed: Set<string>) {
    return this.transaction(() => {
      const row = this.db.prepare(`${this.selection} WHERE id=? AND recipient=?`).get(id, recipient) as MessageRow | undefined
      if (!row || !allowed.has(row.from)) throw new Error('Message unavailable.')
      if (agreement && row.agreement && agreement !== row.agreement) throw new Error('A different agreement has already been recorded. Send a reply to clarify it.')
      this.db.prepare(`UPDATE collaboration_messages SET state=CASE WHEN state='replied' THEN 'replied' ELSE 'acknowledged' END,
        agreement=coalesce(agreement, ?) WHERE id=?`).run(agreement ?? null, id)
      return message({ ...row, state: row.state === 'replied' ? 'replied' : 'acknowledged', agreement: row.agreement ?? agreement ?? null })
    })
  }

  messages(id: string, allowed: Set<string>) {
    const rows = this.db.prepare(`${this.selection} WHERE recipient=? OR sender=? ORDER BY cursor DESC LIMIT 200`).all(id, id) as unknown as MessageRow[]
    return rows.filter(row => allowed.has(row.to === id ? row.from : row.to)).reverse().map(message)
  }

  transcript(id: string, allowed: Set<string>): RepositoryTranscriptMessage[] {
    const peers = [...allowed]
    if (!peers.length) return []
    const rows = this.db.prepare(`SELECT id, sender AS "from", body AS text, created AS createdAt, agent FROM collaboration_messages
      WHERE recipient=? AND agent IS NOT NULL AND sender IN (${peers.map(() => '?').join(',')}) ORDER BY cursor DESC LIMIT 200`)
      .all(id, ...peers) as unknown as (Omit<RepositoryTranscriptMessage, 'agent'> & { agent: string })[]
    return rows.reverse().map(({ agent, ...row }) => ({ ...row, agent: JSON.parse(agent) as AgentIdentity }))
  }

  checks(id: string) {
    return this.db.prepare('SELECT data, versions FROM collaboration_checks WHERE session=? ORDER BY id DESC LIMIT 5').all(id)
      .map(row => ({ result: JSON.parse(String(row.data)) as RepositoryCheckResult, versions: String(row.versions) }))
  }

  addCheck(id: string, result: RepositoryCheckResult, versions: string) {
    this.transaction(() => {
      this.db.prepare('INSERT INTO collaboration_checks(session, data, versions) VALUES (?, ?, ?)').run(id, JSON.stringify(result), versions)
      this.db.prepare('DELETE FROM collaboration_checks WHERE session=? AND id NOT IN (SELECT id FROM collaboration_checks WHERE session=? ORDER BY id DESC LIMIT 5)').run(id, id)
    })
  }
}
