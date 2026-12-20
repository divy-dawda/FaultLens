import test from 'node:test'
import assert from 'node:assert/strict'
import { Monitor, decode, diagnose } from '../server/monitor.js'
import { dependency } from '../server/dependencies.js'
import { Database } from '../server/storage.js'

const attrs = (obj) => Object.entries(obj).map(([key, stringValue]) => ({ key, value: { stringValue } }))
const client = (obj) => dependency({ kind: 3, attributes: attrs(obj) })
const now = Date.now()
function otlp(service, list) {
  return decode({
    resourceSpans: [
      {
        resource: { attributes: attrs({ 'service.name': service }) },
        scopeSpans: [
          {
            spans: list.map(([id, parent, kind, attributes]) => ({
              spanId: id.repeat(16),
              parentSpanId: parent.repeat(16),
              traceId: 'a'.repeat(32),
              name: kind === 3 ? 'private' : 'GET /orders',
              kind,
              attributes: attrs(attributes),
              startTimeUnixNano: now - 600 + '000000',
              endTimeUnixNano: now - 300 + '000000',
            })),
          },
        ],
      },
    ],
  })
}

test('discovers standard and unfamiliar API hosts without storing paths or credentials', () => {
  for (const [address, expected] of [
    ['HTTPS://user:private@API.STRIPE.COM:443/secret?token=private', 'Stripe'],
    ['https://api.stripe.com.lookalike.example/secret', 'api.stripe.com.lookalike.example'],
    ['https://api.myvendor.example/orders?secret', 'api.myvendor.example'],
    ['https://private-bucket.s3.eu-west-1.amazonaws.com/thing', 'Amazon S3'],
    ['http://127.0.0.1:5432/secret', 'Internal HTTP'],
    ['https://internal.local/secret', 'Internal HTTP'],
    ['https://api.openai.com/secret', 'OpenAI'],
  ]) {
    const value = client({ 'http.method': 'GET', 'http.url': address, 'http.status_code': '503' })
    assert.equal(value.service, expected)
    assert.equal(value.error, true)
    assert.doesNotMatch(JSON.stringify(value), /secret|private/)
  }
  assert.equal(client({ 'db.system': 'redis' }).type, 'cache')
  assert.equal(client({ 'db.system.name': 'customdb' }).service, 'customdb')
  assert.equal(client({ 'rpc.system': 'grpc', 'rpc.service': 'stock.Inventory' }).type, 'rpc')
  assert.equal(
    dependency({ kind: 4, attributes: attrs({ 'messaging.system': 'kafka' }) }).service,
    'Kafka',
  )
})

test('joins client and server across separate batches and keeps dependency summaries project-local', (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  const shop = new Monitor(0, db, 'shop')
  shop.add(
    otlp('catalog', [
      ['c', 'b', 2, {}],
      ['d', 'c', 3, { 'db.system': 'postgresql', 'db.operation': 'SELECT' }],
    ]),
  )
  shop.add(
    otlp('gateway', [
      ['a', '', 2, {}],
      ['b', 'a', 3, { 'http.method': 'GET', 'server.address': 'api.catalog.example' }],
    ]),
  )
  shop.tick(now + 100)
  const view = new Monitor(0, db, 'shop').snapshot(5, now + 150)
  assert.equal(view.count, 1)
  assert.deepEqual(view.links, [
    ['gateway', 'catalog'],
    ['catalog', 'PostgreSQL'],
  ])
  assert.equal(view.traces[0].spans.length, 3)
  assert.doesNotMatch(JSON.stringify(view), /private|api.catalog.example/)
  const row = view.services.find((s) => s.name === 'PostgreSQL')
  assert.deepEqual(row.calls.callers, ['catalog'])
  assert.deepEqual(row.calls.operations, [{ name: 'SELECT', count: 1, errors: 0, ms: 300 }])
  assert.equal(new Monitor(0, db, 'other').snapshot(5, now).services.length, 0)
  assert.equal(shop.snapshot(1, now + 61000).services.length, 0)
})

test('abnormal siblings use recurrence and individual thresholds', () => {
  const slow = { id: 'a', ms: 930 },
    spike = { id: 'b', ms: 320 }
  const limit = (s) => (s === slow ? 900 : 80)
  assert.equal(diagnose([slow, spike], limit), spike)
  assert.equal(
    diagnose([slow, spike], limit, (s) => (s === slow ? 2 : 0)),
    slow,
  )
})

test('repeated query time counts overlap once, with evidence of cumulative delays', () => {
  for (const parallel of [false, true]) {
    const store = new Monitor(0)
    for (let i = 0; i < 3; i++) {
      const base = { traceId: String(i), error: false, start: now - 2500 + i * 700 }
      store.add([
        { ...base, id: 'a', name: 'list', service: 'App', ms: parallel ? 180 : 640 },
        ...[0, 1, 2, 3].map((j) => ({
          ...base,
          start: base.start + (parallel ? 0 : j * 150),
          ms: 150,
          id: String(j),
          parent: 'a',
          service: 'PostgreSQL',
          type: 'database',
          name: 'SELECT',
        })),
      ])
    }
    store.tick(now + 100)
    if (parallel) assert.equal(store.incidents.length, 0)
    else {
      const [incident] = store.incidents
      assert.equal(incident.service, 'PostgreSQL')
      assert.equal(incident.detection.observed, 600)
      assert.equal(incident.detection.evidence.calls, 4)
      assert.match(incident.detection.evidence.detail, /600 ms/)
      assert.equal(incident.trace.spans[1].ms, 150)
    }
  }
})
