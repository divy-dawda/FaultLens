import test from 'node:test'
import assert from 'node:assert/strict'
import { Monitor, decode, diagnose } from '../server/monitor.js'
const now = Date.now()
const sample = (id, error = true, ms = 120) => [
  {
    traceId: id,
    id: 'c',
    parent: 'b',
    service: 'Payments',
    error,
    ms,
    name: 'charge',
    start: now - 900,
  },
  { traceId: id, id: 'b', parent: 'a', service: 'Orders', error, ms: ms + 30, start: now - 950 },
  { traceId: id, id: 'a', parent: '', service: 'Gateway', error, ms: ms + 50, start: now - 960 },
]
test('out-of-order spans form a graph, duplicate exports are ignored', () => {
  const store = new Monitor()
  store.add(sample('t'))
  store.add(sample('t'))
  const view = store.snapshot(5, now)
  assert.equal(view.count, 1)
  assert.equal(view.traces[0].spans.length, 3)
  assert.deepEqual(view.links, [
    ['Orders', 'Payments'],
    ['Gateway', 'Orders'],
  ])
  assert.equal(view.metrics[1], 100)
  assert.equal(view.metrics[2], 170)
})
test('three failures open one incident on the deepest failing service and healthy requests resolve it', () => {
  const store = new Monitor()
  for (let i = 0; i < 2; i++) store.add(sample(String(i)))
  store.tick(now + 1000)
  assert.equal(store.incidents.length, 0)
  for (let i = 2; i < 5; i++) store.add(sample(String(i)))
  store.tick(now + 1000)
  const [incident] = store.incidents
  assert.equal(incident.service, 'Payments')
  assert.deepEqual(incident.path, ['Gateway', 'Orders', 'Payments'])
  assert.equal(incident.hits, 5)
  assert.equal(store.snapshot(1, now).services.find((s) => s.name === 'Gateway').state, 'degraded')
  for (let i = 5; i < 8; i++) store.add(sample(String(i), false))
  store.tick(now + 1000)
  assert.ok(incident.end)
  assert.equal(store.incidents.length, 1)
  assert.ok(store.snapshot(1, now).services.every((s) => s.state === 'healthy'))
})
test('slow operations are diagnosed separately from errors', () => {
  assert.equal(diagnose(sample('a', false)), undefined)
  assert.equal(diagnose(sample('b', false, 500)).service, 'Payments')
  const t = sample('c', true, 500)
  t[0].error = false
  assert.equal(diagnose(t).service, 'Orders')
})
test('history is excluded from detection and expires', () => {
  const store = new Monitor()
  for (let i = 0; i < 4; i++) store.add(sample(String(i)), true)
  store.tick(now + 1000)
  assert.equal(store.incidents.length, 0)
  assert.equal(store.snapshot(1, now + 20000).services[0].liveMs, null)
  assert.equal(store.snapshot(1, now + 65000).previous[1], 100)
  store.tick(now + 1800000)
  assert.equal(store.traces.size, 0)
})
test('decodes OTLP JSON and rejects invalid span timing', () => {
  const span = {
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
    startTimeUnixNano: '1000000',
    endTimeUnixNano: '3000000',
    status: { code: 2 },
  }
  const payload = {
    resourceSpans: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'Cart' } }] },
        scopeSpans: [{ spans: [span] }],
      },
    ],
  }
  const [decoded] = decode(payload)
  assert.equal(decoded.service, 'Cart')
  assert.equal(decoded.ms, 2)
  assert.equal(decoded.error, true)
  span.endTimeUnixNano = '0'
  assert.throws(() => decode(payload))
})
