import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { WebSocket } from 'ws'
import { Database } from '../server/storage.js'
import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

for (const open of [true, false]) {
  const mode = open ? 'Open' : 'Invite'
  test(mode + ' signup, project isolation and ingestion', { timeout: 35000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'faultlens-auth-'))
    const file = join(dir, 'test.sqlite')
    const db = new Database(file)
    db.fault = 'none'
    db.close()
    const free = createServer()
    free.listen(0, '127.0.0.1')
    await once(free, 'listening')
    const port = free.address().port
    await new Promise((resolve) => free.close(resolve))
    const origin = 'http://127.0.0.1:' + port
    const code = randomBytes(32).toString('hex')
    const proc = spawn(process.execPath, ['server/main.js'], {
      windowsHide: true,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        FAULTLENS_DB: file,
        FAULTLENS_ORIGIN: 'https://faultlens.example.com',
        FAULTLENS_SIGNUP_CODE: code,
        FAULTLENS_REGISTRATION: open ? 'open' : 'invite',
        FAULTLENS_PRODUCTION: 'true',
        BREVO_API_KEY: '',
        FAULTLENS_EMAIL_FROM: '',
      },
    })
    t.after(async () => {
      if (proc.exitCode === null) {
        const stopped = once(proc, 'exit')
        proc.kill()
        await stopped
      }
      rmSync(dir, { recursive: true, force: true })
    })
    await Promise.race([
      once(proc.stdout, 'data'),
      once(proc, 'exit').then(() => {
        throw Error('test server exited')
      }),
    ])
    const request = async (path, payload, cookie = '', key = '', status = 200) => {
      const res = await fetch(origin + path, {
        method: payload ? 'POST' : 'GET',
        body: payload ? JSON.stringify(payload) : undefined,
        headers: { 'Content-Type': 'application/json', cookie, 'x-faultlens-key': key, origin },
      })
      assert.equal(res.status, status, path)
      const setCookie = res.headers.get('set-cookie')
      if (setCookie) assert.match(setCookie, /HttpOnly; SameSite=Strict; Max-Age=\d+; Secure/)
      return { ...(await res.json()), cookie: setCookie?.split(';')[0] }
    }
    const live = (account, project) =>
      new WebSocket('ws://127.0.0.1:' + port + '/live?source=' + project + '&user=' + account.user.id, {
        headers: { cookie: account.cookie, origin },
      })
    const credentials = {
      email: 'test@example.invalid',
      password: randomBytes(24).toString('hex'),
      ...(open ? {} : { code }),
    }
    const guest = await request('/api/workspace')
    assert.equal(guest.registrationCodeRequired, !open)
    assert.equal(JSON.stringify(guest).includes(code), false)
    if (!open) {
      await request('/api/signup', { ...credentials, code: undefined }, '', '', 403)
      await request('/api/signup', { ...credentials, code: 'incorrect' }, '', '', 403)
    }
    await request('/api/projects', { name: 'A' }, '', '', 401)
    await request('/api/fault', { fault: 'none' }, '', '', 401)
    const one = await request('/api/signup', credentials)
    await request('/api/signup', credentials, '', '', 409)
    const two = await request('/api/signup', { ...credentials, email: 'second@example.invalid' })
    await request('/api/login', { ...credentials, password: credentials.password + 'x' }, '', '', 401)
    const a = await request('/api/projects', { name: 'Checkout' }, one.cookie, '', 201)
    const b = await request('/api/projects', { name: 'Inventory' }, one.cookie, '', 201)
    assert.notEqual(a.token, b.token)
    const repoPath = '/api/projects/' + a.id + '/repository'
    const link = { service: 'shop', repo: 'https://github.com/example/shop.git' }
    await request(repoPath, link, '', a.token, 401)
    await request(repoPath, link, two.cookie, '', 404)
    await request('/api/projects/demo/repository', link, one.cookie, '', 404)
    await request(repoPath, { ...link, repo: 'https://example.invalid/owner/repo' }, one.cookie, '', 400)
    await request(repoPath, link, one.cookie)
    const linked = (await request('/api/workspace', null, one.cookie)).projects
    assert.deepEqual(linked.find((p) => p.id === a.id).repositories, [
      { service: 'shop', repo: 'example/shop' },
    ])
    assert.deepEqual(linked.find((p) => p.id === b.id).repositories, [])
    const alerts = '/api/projects/' + a.id + '/alerts'
    const preferences = {
      action: 'save',
      email: false,
      slack: 'https://hooks.slack.com/services/T/B/test-secret',
      discord: false,
      errors: true,
      latency: false,
      recovery: true,
      hits: 6,
      ms: 0,
    }
    await request(alerts, null, '', a.token, 401)
    await request(alerts, preferences, two.cookie, '', 404)
    await request(alerts, null, two.cookie, '', 404)
    await request('/api/projects/demo/alerts', preferences, one.cookie, '', 404)
    await request(alerts, { ...preferences, email: true }, one.cookie, '', 400)
    const saved = await request(alerts, preferences, one.cookie)
    assert.deepEqual(saved.channels, ['slack'])
    assert.equal(saved.canEmail, false)
    assert.ok(!JSON.stringify(saved).includes('test-secret'))
    assert.equal((await request(alerts, null, one.cookie)).hits, 6)
    await request('/api/projects', { name: 'checkout' }, one.cookie, '', 409)
    assert.deepEqual((await request('/api/workspace', null, two.cookie)).projects, [])
    await request('/api/projects/' + a.id + '/keys', {}, two.cookie, '', 404)
    await request('/api/projects/' + a.id + '/keys/' + a.keyId + '/revoke', {}, two.cookie, '', 404)
    const other = await request('/api/projects', { name: 'Checkout' }, two.cookie, '', 201)
    assert.notEqual(a.id, other.id)
    await assert.rejects(once(live(two, a.id), 'open'), /401/)
    const data = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'Cart' } }] },
          scopeSpans: [
            {
              spans: [
                {
                  name: 'checkout',
                  traceId: '1'.repeat(32),
                  spanId: '2'.repeat(16),
                  startTimeUnixNano: String(Date.now() - 30) + '000000',
                  endTimeUnixNano: String(Date.now()) + '000000',
                },
              ],
            },
          ],
        },
      ],
    }
    await request('/v1/traces', data, one.cookie, '', 401)
    const binary = (key, bytes, path = '/v1/traces') =>
      fetch(origin + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-protobuf', 'x-faultlens-key': key },
        body: Buffer.from(bytes),
      })
    assert.equal((await binary('', [255])).status, 401)
    assert.equal((await binary(a.token, [255])).status, 400)
    assert.equal((await binary(a.token, [], '/api/signup')).status, 415)
    const success = await binary(a.token, [])
    assert.equal(success.status, 200)
    assert.equal(success.headers.get('content-type'), 'application/x-protobuf')
    assert.equal((await success.arrayBuffer()).byteLength, 0)
    await request('/demo/traces', data, one.cookie, a.token, 403)
    await request('/v1/traces', data, '', a.token)
    const workspace = await request('/api/workspace', null, one.cookie)
    assert.equal(workspace.projects.find((p) => p.id === a.id).count, 1)
    assert.equal(workspace.projects.find((p) => p.id === b.id).count, 0)
    const isolated = await request('/api/workspace', null, two.cookie)
    assert.deepEqual(
      isolated.projects.map((p) => [p.id, p.count]),
      [[other.id, 0]],
    )
    assert.ok(!JSON.stringify(workspace).includes(a.token))
    data.resourceSpans[0].resource.attributes[0].value.stringValue = 'sample-gateway'
    data.resourceSpans[0].scopeSpans[0].spans[0].name = 'FaultLens connection test'
    await request('/v1/traces', data, '', b.token)
    const sample = (await request('/api/workspace', null, one.cookie)).projects.find(
      (p) => p.id === b.id,
    )
    assert.ok(sample.last)
    assert.equal(sample.appLast, 0)
    const exporter = new OTLPTraceExporter({
      url: origin + '/v1/traces',
      headers: { 'x-faultlens-key': b.token },
    })
    const provider = new BasicTracerProvider({
      resource: resourceFromAttributes({ 'service.name': 'checkout-api' }),
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    })
    provider.getTracer('example').startSpan('hello').end()
    await provider.shutdown()
    const connected = (await request('/api/workspace', null, one.cookie)).projects.find(
      (p) => p.id === b.id,
    )
    assert.ok(connected.appLast)
    assert.equal(connected.count, 2)
    const socket = live(one, a.id)
    const [frame] = await once(socket, 'message')
    assert.equal(JSON.parse(frame).services[0].name, 'Cart')
    const next = await request('/api/projects/' + a.id + '/keys', {}, one.cookie, '', 201)
    await request('/api/projects/' + a.id + '/keys/' + a.keyId + '/revoke', {}, one.cookie)
    await request('/v1/traces', data, '', a.token, 401)
    assert.equal((await binary(a.token, [])).status, 401)
    await request('/v1/traces', data, '', next.token)
    const closed = once(socket, 'close')
    await request('/api/logout', {}, one.cookie)
    assert.equal((await closed)[0], 4001)
    assert.equal((await request('/api/workspace', null, one.cookie)).user, null)
    const again = await request('/api/login', {
      email: credentials.email,
      password: credentials.password,
    })
    assert.equal(again.projects.length, 2)
    assert.notEqual(again.cookie, one.cookie)
    if (open) {
      for (let i = 0; i < 4; i++) {
        await request('/api/projects', { name: 'Test ' + i }, two.cookie, '', 201)
        await request('/api/projects/' + other.id + '/keys', {}, two.cookie, '', 201)
      }
      await request('/api/projects', { name: 'Overflow' }, two.cookie, '', 409)
      await request('/api/projects/' + other.id + '/keys', {}, two.cookie, '', 409)
      const scope = data.resourceSpans[0].scopeSpans[0]
      const span = scope.spans[0]
      scope.spans = Array(1001).fill(span)
      await request('/v1/traces', data, '', other.token, 429)
      scope.spans = [span]
      await request('/v1/traces', data, '', next.token)
      await request('/api/signup', credentials, '', '', 409)
      await request('/api/signup', credentials, '', '', 409)
      await request('/api/signup', credentials, '', '', 429)
    }
    const stored = new Database(file)
    try {
      const account = stored.db.prepare('SELECT password_hash FROM users WHERE id=?').get(one.user.id)
      assert.notEqual(account.password_hash, credentials.password)
      assert.equal(
        stored.db.prepare('SELECT count(*) AS n FROM ingest_keys WHERE digest=?').get(next.token).n,
        0,
      )
      stored.db.prepare('UPDATE sessions SET expires=0 WHERE owner=?').run(one.user.id)
      assert.equal((await request('/api/workspace', null, again.cookie)).user, null)
      const path = '/api/account/delete'
      const confirm = { confirmEmail: credentials.email, password: credentials.password }
      await request(path, confirm, '', '', 401)
      await request(path, confirm, again.cookie, '', 401)
      await request(path, confirm, two.cookie, '', 400)
      const fresh = await request('/api/login', credentials)
      const second = await request('/api/login', credentials)
      await request(path, { password: credentials.password }, fresh.cookie, '', 400)
      await request(path, { ...confirm, password: credentials.password + 'x' }, fresh.cookie, '', 403)
      const stream = live(second, a.id)
      await once(stream, 'message')
      const end = once(stream, 'close')
      const deleted = await request(path, confirm, fresh.cookie)
      assert.equal(deleted.deleted, true)
      assert.equal(deleted.cookie, 'faultlens_session=')
      assert.equal((await end)[0], 4001)
      for (const session of [fresh, second]) {
        assert.equal((await request('/api/workspace', null, session.cookie)).user, null)
      }
      await request('/api/login', credentials, '', '', 401)
      for (const token of [next.token, b.token]) await request('/v1/traces', data, '', token, 401)
      await request('/v1/traces', data, '', other.token)
      assert.ok(
        (await request('/api/workspace', null, two.cookie)).projects.some((p) => p.id === other.id),
      )
      for (const id of [a.id, b.id]) {
        assert.equal(stored.db.prepare('SELECT id FROM projects WHERE id=?').get(id), undefined)
        assert.equal(stored.db.prepare('SELECT id FROM ingest_keys WHERE project=?').get(id), undefined)
        assert.equal(stored.db.prepare('SELECT id FROM traces WHERE source=?').get(id), undefined)
        assert.equal(stored.db.prepare('SELECT 1 FROM repositories WHERE project=?').get(id), undefined)
        for (const table of ['alert_routes', 'alert_settings', 'alert_jobs', 'alert_usage'])
          assert.equal(
            stored.db.prepare('SELECT 1 FROM ' + table + ' WHERE project=?').get(id),
            undefined,
          )
      }
    } finally {
      stored.close()
    }
  })
}
