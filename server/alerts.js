import { randomUUID } from 'node:crypto'
import { ApiError } from './accounts.js'
import { Webhooks, notification, webhook } from './notifications.js'

const channels = ['email', 'slack', 'discord']
const defaults = { errors: true, latency: true, recovery: true, hits: 3, ms: 0 }
const minute = 60000
const day = 1440 * minute
const invalid = () => new ApiError(400, 'Invalid alert settings.')

export class Alerts {
  constructor(database, origin, mailer) {
    this.database = database
    this.db = database.db
    this.origin = origin
    this.mailer = mailer
    this.hooks = new Webhooks(database.file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS alert_settings(
        project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, rules TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS alert_routes(
        project TEXT REFERENCES projects(id) ON DELETE CASCADE, channel TEXT, secret TEXT,
        PRIMARY KEY(project,channel)
      );
      CREATE TABLE IF NOT EXISTS alert_jobs(
        id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, channel TEXT, incident TEXT,
        phase TEXT, summary TEXT, state TEXT, updated INTEGER, attempts INTEGER, due INTEGER,
        FOREIGN KEY(project,channel) REFERENCES alert_routes(project,channel) ON DELETE CASCADE,
        UNIQUE(project,channel,incident,phase)
      );
      CREATE INDEX IF NOT EXISTS alert_pending ON alert_jobs(state,due);
      CREATE INDEX IF NOT EXISTS alert_recent ON alert_jobs(project,id DESC);
      CREATE TABLE IF NOT EXISTS alert_usage(
        project TEXT REFERENCES projects(id) ON DELETE CASCADE, channel TEXT, at INTEGER
      );
      CREATE INDEX IF NOT EXISTS alert_time ON alert_usage(at);
      CREATE TABLE IF NOT EXISTS alert_mail_budget(sent INTEGER NOT NULL);
    `)
    this.enqueue = this.db.prepare(`INSERT OR IGNORE INTO alert_jobs
      (project,channel,incident,phase,summary,state,updated,attempts,due)
      VALUES (?,?,?,?,?,'pending',?,0,?)`)
    this.pending = this.db.prepare(`SELECT j.*,r.secret,p.name,u.email,v.verified
      FROM alert_jobs j JOIN alert_routes r USING(project,channel)
      JOIN projects p ON p.id=j.project JOIN users u ON u.id=p.owner
      LEFT JOIN verified_emails v ON v.owner=u.id
      WHERE j.state='pending' AND j.due<=? AND (j.phase!='resolved' OR EXISTS (
        SELECT 1 FROM alert_jobs o WHERE o.project=j.project AND o.channel=j.channel AND
        o.incident=j.incident AND o.phase='opened' AND o.state='sent'))
      ORDER BY j.due,j.id LIMIT 5`)
    database.alerts = this
  }

  rules(project) {
    const row = this.db.prepare('SELECT rules FROM alert_settings WHERE project=?').get(project)
    return row ? JSON.parse(row.rules) : defaults
  }

  // This is called only after the session check. No secret is ever returned.
  handle(user, project, input) {
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id=? AND owner=?').get(project, user.id))
      throw new ApiError(404, 'Project not found.')
    const canEmail =
      !!this.mailer && !!this.db.prepare('SELECT 1 FROM verified_emails WHERE owner=?').get(user.id)
    const routes = () =>
      this.db
        .prepare('SELECT channel FROM alert_routes WHERE project=?')
        .all(project)
        .map((r) => r.channel)
    if (input !== undefined) {
      if (input?.action === 'save') {
        const { errors, latency, recovery, hits, ms, email } = input
        if (
          ![errors, latency, recovery, email].every((v) => typeof v === 'boolean') ||
          !Number.isInteger(hits) ||
          hits < 3 ||
          hits > 10000 ||
          !Number.isInteger(ms) ||
          ms < 0 ||
          ms > 3600000
        )
          throw invalid()
        if (email && !canEmail) throw new ApiError(400, 'Verified email delivery is unavailable.')
        this.database.transaction(() => {
          for (const channel of channels) {
            const value = input[channel]
            if (channel !== 'email' && value === null) {
              if (!routes().includes(channel))
                throw new ApiError(409, 'Channel changed. Reopen alert settings.')
              continue
            }
            if (channel === 'email' && email && routes().includes('email')) continue
            this.db
              .prepare('DELETE FROM alert_routes WHERE project=? AND channel=?')
              .run(project, channel)
            if (value === false) continue
            const secret = channel === 'email' ? null : this.hooks.seal(project, channel, value)
            this.db.prepare('INSERT INTO alert_routes VALUES (?,?,?)').run(project, channel, secret)
          }
          if (!errors && !latency && routes().length)
            throw new ApiError(400, 'Select at least one incident type.')
          this.db
            .prepare('INSERT OR REPLACE INTO alert_settings VALUES(?,?)')
            .run(project, JSON.stringify({ errors, latency, recovery, hits, ms }))
          if (!recovery)
            this.db
              .prepare("DELETE FROM alert_jobs WHERE project=? AND phase='resolved' AND state='pending'")
              .run(project)
        })
      } else if (input?.action === 'test' && routes().includes(input.channel)) {
        const now = Date.now()
        if (
          this.db
            .prepare(
              `SELECT 1 FROM alert_jobs WHERE project=? AND channel=? AND phase='test' AND updated>?`,
            )
            .get(project, input.channel, now - minute) ||
          this.db
            .prepare('SELECT 1 FROM alert_usage WHERE project=? AND channel=? AND at>?')
            .get(project, input.channel, now - minute)
        )
          throw new ApiError(429, 'Wait one minute before testing this channel again.')
        this.enqueue.run(project, input.channel, randomUUID(), 'test', '{}', now, now)
      } else throw invalid()
    }
    const history = this.db
      .prepare(
        `SELECT channel,phase,state,updated,attempts,
      CASE WHEN phase!='test' THEN incident END AS incident
      FROM alert_jobs WHERE project=? ORDER BY id DESC LIMIT 6`,
      )
      .all(project)
    return { ...this.rules(project), canEmail, channels: routes(), history }
  }

  record(project, changes) {
    const routes = this.db.prepare('SELECT channel FROM alert_routes WHERE project=?').all(project)
    if (!routes.length) return
    const rules = this.rules(project)
    const now = Date.now()
    for (const i of changes) {
      if (i.end) {
        if (!rules.recovery) continue
      } else if (
        i.hits < rules.hits ||
        (i.critical ? !rules.errors : !rules.latency || (i.detection?.observed ?? 0) < rules.ms)
      )
        continue
      for (const { channel } of routes) {
        if (
          i.end &&
          !this.db
            .prepare(
              `SELECT 1 FROM alert_jobs WHERE project=? AND channel=? AND incident=?
          AND phase='opened' AND state IN ('pending','sent')`,
            )
            .get(project, channel, i.id)
        )
          continue
        const summary = JSON.stringify({
          service: i.service,
          critical: i.critical,
          hits: i.hits,
          ms: i.detection?.observed ?? 0,
          at: i.end || i.start,
        })
        this.enqueue.run(project, channel, i.id, i.end ? 'resolved' : 'opened', summary, now, now)
      }
    }
  }

  reserve(job, now) {
    const email = job.channel === 'email'
    const usage = this.db.prepare(
      'SELECT count(*) n FROM alert_usage WHERE project=? AND channel=? AND at>?',
    )
    if (usage.get(job.project, job.channel, now - (email ? day : 60 * minute)).n >= (email ? 10 : 120))
      return false
    if (email) {
      if (!this.mailer || !job.verified) return false
      // Reserve at least 50 of the shared 250 daily attempts for authentication.
      this.db.prepare('DELETE FROM mail_budget WHERE sent<=?').run(now - day)
      this.db.prepare('DELETE FROM alert_mail_budget WHERE sent<=?').run(now - day)
      if (
        this.db.prepare('SELECT count(*) n FROM mail_budget').get().n >= 200 ||
        this.db.prepare('SELECT count(*) n FROM alert_mail_budget').get().n >= 40
      )
        return false
      this.db.prepare('INSERT INTO mail_budget VALUES(?)').run(now)
      this.db.prepare('INSERT INTO alert_mail_budget VALUES(?)').run(now)
    }
    this.db.prepare('INSERT INTO alert_usage VALUES(?,?,?)').run(job.project, job.channel, now)
    return true
  }

  finish(job, state, now) {
    const updated = this.db
      .prepare('UPDATE alert_jobs SET state=?,updated=?,due=? WHERE id=?')
      .run(state, now, now + (job.attempts === 0 ? 15000 : 60000), job.id)
    if (!updated.changes) return
    if (job.phase === 'opened' && (state === 'failed' || state === 'limited'))
      this.db
        .prepare(
          "DELETE FROM alert_jobs WHERE project=? AND channel=? AND incident=? AND phase='resolved'",
        )
        .run(job.project, job.channel, job.incident)
  }

  async deliver(job, now) {
    if (job.attempts >= 3) return this.finish(job, 'failed', now)
    if (!this.reserve(job, now)) return this.finish(job, 'limited', now)
    this.db
      .prepare('UPDATE alert_jobs SET attempts=attempts+1,due=? WHERE id=?')
      .run(now + 30000, job.id)
    let status
    try {
      const message = notification(this.origin, job)
      if (job.channel === 'email') {
        await this.mailer(job.email, 'incident', message)
        status = 200
      } else {
        const url = this.hooks.open(job.project, job.channel, job.secret)
        status = await webhook(job.channel, url, message)
      }
    } catch (error) {
      // Provider exceptions may contain the webhook URL. Never persist or log them.
      status = error.status || 503
    }
    const retry = job.attempts < 2 && (status === 429 || status >= 500)
    this.finish(job, status >= 200 && status < 300 ? 'sent' : retry ? 'pending' : 'failed', Date.now())
  }

  async drain(now = Date.now()) {
    if (this.busy) return
    this.busy = true
    try {
      if (!this.cleanup || this.cleanup <= now) {
        this.cleanup = now + 60 * minute
        this.db.prepare('DELETE FROM alert_usage WHERE at<=?').run(now - day)
        this.db
          .prepare(
            `DELETE FROM alert_jobs WHERE updated<? AND state!='pending'
          AND NOT EXISTS (SELECT 1 FROM incidents WHERE source=alert_jobs.project AND id=alert_jobs.incident)`,
          )
          .run(now - day)
      }
      await Promise.all(this.pending.all(now).map((job) => this.deliver(job, now)))
    } finally {
      this.busy = false
    }
  }
}
