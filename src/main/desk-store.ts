import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { defaultPolicy, type Employee, type Policy, type Exclusion } from '../shared/service-desk'
export type Saved = {
  team: Employee[]
  policy: Policy
  revision: number
  since: number
  checked: number
  alerts: Record<string, { target: string; level: number; time: number; delivery: string }>
}
type Storage = Pick<
  typeof import('electron').safeStorage,
  'encryptString' | 'decryptString' | 'isEncryptionAvailable'
>
export class DeskStore {
  constructor(
    private file: string,
    private storage: Storage
  ) {}
  private open() {
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new DatabaseSync(this.file)
    try {
      db.exec(`PRAGMA busy_timeout=2500;
 CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY,profile BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,policy BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS ai_exclusions(k TEXT PRIMARY KEY, stamp INTEGER NOT NULL, data BLOB NOT NULL);
 CREATE INDEX IF NOT EXISTS ai_exclusions_time ON ai_exclusions(stamp);
 CREATE TABLE IF NOT EXISTS monitor_state(id INTEGER PRIMARY KEY CHECK(id=1),data BLOB NOT NULL);`)
      return db
    } catch (e) {
      db.close()
      throw e
    }
  }
  private decrypt(data: unknown) {
    return JSON.parse(this.storage.decryptString(Buffer.from(data as Uint8Array)))
  }
  private encrypt(data: unknown) {
    return this.storage.encryptString(JSON.stringify(data))
  }
  exclusions(start?: number, end?: number): Exclusion[] {
    if (!existsSync(this.file)) return []
    const db = this.open()
    try {
      const rows =
        start === undefined
          ? db.prepare('SELECT data FROM ai_exclusions ORDER BY rowid DESC LIMIT 20').all()
          : db
              .prepare('SELECT data FROM ai_exclusions WHERE stamp BETWEEN ? AND ?')
              .all(start, end!)
      return rows.map((r) => this.decrypt(r.data))
    } finally {
      db.close()
    }
  }
  exclude(row: Exclusion) {
    const db = this.open()
    try {
      const key = createHash('sha256')
        .update(JSON.stringify([row.group, row.target]))
        .digest('hex')
      db.prepare('INSERT OR IGNORE INTO ai_exclusions VALUES(?,?,?)').run(
        key,
        row.time,
        this.encrypt(row)
      )
    } finally {
      db.close()
    }
  }
  revision() {
    if (!existsSync(this.file)) return 0
    const db = this.open()
    try {
      return Number(db.prepare('SELECT revision FROM settings').get()?.revision || 0)
    } finally {
      db.close()
    }
  }
  read(): Saved {
    const empty = { team: [], policy: defaultPolicy, revision: 0, since: 0, checked: 0, alerts: {} }
    if (!existsSync(this.file)) return empty
    const db = this.open()
    try {
      const row = db.prepare('SELECT revision,policy FROM settings').get()
      if (!row) return empty
      const runtime = db.prepare('SELECT data FROM monitor_state').get()
      if (!runtime) throw Error('监控状态缺失')
      const team = db
        .prepare('SELECT profile FROM employees ORDER BY rowid')
        .all()
        .map((r) => this.decrypt(r.profile))
      return {
        team,
        revision: Number(row.revision),
        policy: this.decrypt(row.policy),
        ...this.decrypt(runtime.data)
      }
    } finally {
      db.close()
    }
  }
  write(s: Saved, settings: boolean) {
    if (!this.storage.isEncryptionAvailable()) throw Error('系统加密服务不可用，未保存')
    const db = this.open()
    try {
      db.exec('BEGIN IMMEDIATE')
      const version = Number(db.prepare('SELECT revision FROM settings').get()?.revision || 0)
      if (version !== s.revision - (settings ? 1 : 0)) throw Error('配置已变更，请刷新后重试')
      if (settings) {
        db.prepare('INSERT OR REPLACE INTO settings VALUES(1,?,?)').run(
          s.revision,
          this.encrypt(s.policy)
        )
        db.exec('DELETE FROM employees')
        const add = db.prepare('INSERT INTO employees VALUES(?,?)')
        for (const e of s.team) add.run(e.id, this.encrypt(e))
      }
      db.prepare('INSERT OR REPLACE INTO monitor_state VALUES(1,?)').run(
        this.encrypt({ since: s.since, checked: s.checked, alerts: s.alerts })
      )
      db.exec('COMMIT')
    } finally {
      db.close()
    }
  }
}
