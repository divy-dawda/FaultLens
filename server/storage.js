import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// One local writer. The live monitor is a bounded cache of these records.
export class Database {
  constructor(file = process.env.FAULTLENS_DB || 'data/faultlens.sqlite') {
    this.file = file
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=NORMAL;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS traces (
        source TEXT NOT NULL, id TEXT NOT NULL, started INTEGER NOT NULL,
        evaluated INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(source,id)
      );
      CREATE INDEX IF NOT EXISTS recent ON traces(source,started);
      CREATE TABLE IF NOT EXISTS incidents (
        source TEXT NOT NULL, id TEXT NOT NULL, started INTEGER NOT NULL,
        body TEXT NOT NULL, PRIMARY KEY(source,id)
      );
      CREATE TABLE IF NOT EXISTS detector (
        source TEXT PRIMARY KEY, body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
    this.saveTrace = this.db.prepare('INSERT OR REPLACE INTO traces VALUES(?,?,?,?,?)')
    this.finish = this.db.prepare('UPDATE traces SET evaluated=1 WHERE source=? AND id=?')
    this.remove = this.db.prepare('DELETE FROM traces WHERE source=? AND id=?')
    this.saveIncident = this.db.prepare('INSERT OR REPLACE INTO incidents VALUES(?,?,?,?)')
    this.removeIncident = this.db.prepare('DELETE FROM incidents WHERE source=? AND id=?')
    this.saveDetector = this.db.prepare('INSERT OR REPLACE INTO detector VALUES(?,?)')
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  get fault() {
    return this.db.prepare("SELECT value FROM settings WHERE name='demoFault'").get()?.value
  }
  set fault(value) {
    this.db.prepare("INSERT OR REPLACE INTO settings VALUES('demoFault',?)").run(value)
  }

  restore(monitor, now = Date.now()) {
    const { source } = monitor
    this.db.prepare('DELETE FROM traces WHERE source=? AND started<?').run(source, now - 1800000)
    const rows = this.db.prepare(
      'SELECT evaluated,body FROM traces WHERE source=? ORDER BY started,rowid',
    )
    for (const row of rows.iterate(source)) {
      const t = JSON.parse(row.body)
      t.evaluated = !!row.evaluated
      monitor.traces.set(t.id, t)
    }
    monitor.incidents = this.db
      .prepare('SELECT body FROM incidents WHERE source=? ORDER BY started DESC,rowid DESC')
      .all(source)
      .map((row) => JSON.parse(row.body))
    const row = this.db.prepare('SELECT body FROM detector WHERE source=?').get(source)
    if (row) {
      const state = JSON.parse(row.body)
      monitor.sequence = state.sequence
      monitor.detector.restore(state.operations)
    }
  }

  ingest(source, traces, expired = []) {
    this.transaction(() => {
      for (const t of traces)
        this.saveTrace.run(source, t.id, t.root.start, +t.evaluated, JSON.stringify(t))
      for (const id of expired) this.remove.run(source, id)
    })
  }

  // Persist evaluation flags and their consequences together. A restart must
  // neither lose an incident nor count the same request twice.
  checkpoint(monitor, evaluated, expired, changed, removed) {
    if (!evaluated.length && !expired.length) return
    const { source } = monitor
    this.transaction(() => {
      for (const id of expired) this.remove.run(source, id)
      if (!evaluated.length) return
      for (const id of evaluated) this.finish.run(source, id)
      for (const i of changed) this.saveIncident.run(source, i.id, i.start, JSON.stringify(i))
      for (const i of removed) this.removeIncident.run(source, i.id)
      // Queue notifications in the same transaction as the incident changes.
      if (source !== 'demo' && changed.size) this.alerts?.record(source, changed)
      this.saveDetector.run(
        source,
        JSON.stringify({ sequence: monitor.sequence, operations: monitor.detector.serialize() }),
      )
    })
  }
  close() {
    this.db.close()
  }
}
