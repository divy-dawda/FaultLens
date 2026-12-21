import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from '../server/storage.js'
import { Accounts } from '../server/accounts.js'
import { Alerts } from '../server/alerts.js'
import { Monitor } from '../server/monitor.js'
import { brevoMailer, EmailCodes } from '../server/email.js'

const origin = 'https://faultlens.example.invalid'
const user = { id: 'user', email: 'owner@example.invalid' }
const slack = 'https://hooks.slack.com/services/T1/B2/secret-3'
const discord = 'https://discord.com/api/webhooks/12345/secret-4'
const settings = {
  action: 'save',
  errors: true,
  latency: true,
  recovery: true,
  hits: 3,
  ms: 0,
  email: true,
  slack,
  discord,
}
const action = (channel) => ({ action: 'test', channel })
const incident = {
  id: 'INC-1',
  start: Date.now(),
  critical: true,
  service: 'Orders @everyone',
  hits: 3,
  detection: { observed: 502 },
  reason: 'sensitive',
}

function fixture(t, file = ':memory:') {
  const requests = []
  let respond = () => 200
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body), redirect: options.redirect })
    return new Response(null, { status: respond(url) })
  })
  const mail = brevoMailer(
    { BREVO_API_KEY: 'dummy', FAULTLENS_EMAIL_FROM: 'sender@example.invalid' },
    origin,
  )
  let database
  function start() {
    database?.close()
    database = new Database(file)
    const db = database.db
    const codes = new EmailCodes(db, mail)
    new Accounts(database, origin, { codes })
    db.exec(`INSERT OR IGNORE INTO users VALUES ('user','owner@example.invalid','salt','hash');
      INSERT OR IGNORE INTO verified_emails VALUES ('user',123);
      INSERT OR IGNORE INTO projects VALUES ('shop','user','Shop',123);`)
    const alerts = new Alerts(database, origin, mail)
    return {
      db,
      alerts,
      monitor: new Monitor(0, database, 'shop'),
      configure: (input) => alerts.handle(user, 'shop', input),
    }
  }
  t.after(() => database.close())
  return {
    ...start(),
    restart: start,
    requests,
    respondWith: (f) => {
      respond = f
    },
  }
}

test('real incident and recovery survive restart, deduplicate per channel and minimize payloads', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'faultlens-alerts-'))
  try {
    const { monitor, configure, requests, restart, db } = fixture(t, join(dir, 'alerts.sqlite'))
    assert.deepEqual(configure().channels, [])
    configure({ ...settings, hits: 4 })
    const secrets = db.prepare('SELECT secret FROM alert_routes').all()
    assert.doesNotMatch(JSON.stringify(secrets), /secret-3|secret-4|https:/)
    let n = 0
    function send(store, count, error) {
      for (let i = 0; i < count; i++) {
        store.add([
          {
            traceId: String(++n),
            id: 'a',
            service: 'Orders @everyone',
            name: 'sensitive',
            message: 'confidential',
            ms: 120,
            error,
            start: incident.start - 5000 + n * 200,
          },
        ])
      }
      store.tick()
    }
    send(monitor, 3, true)
    assert.equal(monitor.incidents.length, 1)
    assert.equal(configure().history.length, 0)
    send(monitor, 1, true)
    assert.equal(configure().history.length, 3)
    const next = restart()
    await next.alerts.drain()
    assert.equal(requests.length, 3)
    assert.ok(next.configure().history.every((r) => r.state === 'sent'))
    assert.doesNotMatch(
      JSON.stringify(requests.map((r) => r.body)),
      /sensitive|confidential|@everyone|secret-|single-use/,
    )
    const mail = requests.find((r) => r.url.includes('brevo.com')).body
    assert.deepEqual(mail.to, [{ email: user.email }])
    assert.match(mail.textContent, /app#incidents\?project=shop&incident=INC-001/)
    assert.equal(requests.find((r) => r.url === slack).body.blocks[0].text.type, 'plain_text')
    assert.deepEqual(
      requests.find((r) => r.url === discord + '?wait=true').body.allowed_mentions.parse,
      [],
    )
    send(next.monitor, 2, true)
    await next.alerts.drain()
    assert.equal(requests.length, 3)
    send(next.monitor, 3, false)
    await next.alerts.drain()
    assert.equal(requests.length, 6)
    assert.match(requests[3].body.content, /Incident resolved/)
    await restart().alerts.drain()
    assert.equal(requests.length, 6)
  } finally {
    // Fixture closes its final database before this cleanup runs.
    t.after(() => rmSync(dir, { recursive: true, force: true }))
  }
})

test('webhook validation, opt-out, test throttling and transactional rollback', async (t) => {
  const { alerts, configure, requests, db } = fixture(t)
  configure(settings)
  for (const url of [
    'http://localhost',
    'https://hooks.slack.com@other.invalid/services/A/B/C',
    slack + '?link=a',
    slack + '#redirect',
    slack + '/../path',
    discord,
  ]) {
    assert.throws(() => configure({ ...settings, slack: url }), { status: 400 })
  }
  for (const hits of [0, 2, 4.5, 10001, '3'])
    assert.throws(() => configure({ ...settings, hits }), { status: 400 })
  assert.throws(() => configure({ ...settings, errors: false, latency: false }), { status: 400 })
  assert.equal(configure().channels.length, 3)
  const row = db.prepare("SELECT secret FROM alert_routes WHERE channel='slack'").get()
  assert.throws(() => alerts.hooks.open('another-project', 'slack', row.secret))
  configure(action('slack'))
  assert.throws(() => configure(action('slack')), { status: 429 })
  configure({ ...settings, slack: false, discord: null })
  await alerts.drain()
  assert.equal(requests.length, 0)
  db.exec('DELETE FROM verified_emails')
  assert.throws(() => configure(settings), { status: 400 })
})

test('delivery retries transient failures, refuses redirects and orders recoveries after openings', async (t) => {
  const { alerts, requests, configure, respondWith } = fixture(t)
  configure({ ...settings, email: false })
  respondWith((url) => (url === slack ? 302 : 503))
  alerts.record('shop', [incident])
  alerts.record('shop', [{ ...incident, end: Date.now() }])
  await alerts.drain()
  assert.equal(requests.length, 2)
  assert.ok(requests.every((r) => r.redirect === 'manual'))
  assert.equal(configure().history.find((r) => r.channel === 'slack').state, 'failed')
  await alerts.drain()
  assert.equal(requests.length, 2)
  respondWith(() => 200)
  await alerts.drain(Date.now() + 20000)
  await alerts.drain(Date.now() + 21000)
  assert.equal(requests.length, 4)
  assert.match(requests[3].body.content, /Incident resolved/)
})

test('filters latency at detection, skips unmatched recoveries and preserves the OTP budget', async (t) => {
  const { alerts, requests, configure, db } = fixture(t)
  configure({ ...settings, errors: false, ms: 600, slack: false, discord: false })
  alerts.record('shop', [incident, { ...incident, critical: false }, { ...incident, end: Date.now() }])
  assert.equal(configure().history.length, 0)
  const record = db.prepare('INSERT INTO mail_budget VALUES(?)')
  for (let i = 0; i < 200; i++) record.run(Date.now())
  alerts.record('shop', [{ ...incident, critical: false, detection: { observed: 600 } }])
  await alerts.drain()
  assert.equal(requests.length, 0)
  assert.equal(configure().history[0].state, 'limited')
  assert.equal(db.prepare('SELECT count(*) n FROM mail_budget').get().n, 200)
})
