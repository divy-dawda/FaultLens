import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, analysisReport } from '../src/diagnosis.js'
import { Monitor } from '../server/monitor.js'

function incident(type, message, service = 'orders') {
  const span = {
    id: 's',
    parent: '',
    service,
    type,
    message,
    name: 'read',
    error: !!message,
    ms: 900,
    start: 1000,
  }
  return {
    id: 'INC-001',
    start: 2000,
    service,
    critical: span.error,
    path: [service],
    trace: { root: span, spans: [span] },
    detection: {
      operation: span.name,
      spanId: 's',
      observed: span.ms,
      limit: 400,
      median: null,
      samples: 4,
    },
  }
}

test('local model distinguishes provider signals and driver failures', () => {
  for (const [type, message, expected] of [
    ['api', 'POST returned HTTP 429', 'throttle'],
    ['api', 'HTTP 403', 'access'],
    ['api', 'HTTP 422', 'invalid'],
    [undefined, 'Payment endpoint returned HTTP 503', 'http-server'],
    ['api', 'HTTP 504', 'timeout'],
    ['database', 'timed out waiting for a connection from the pool', 'pool'],
    ['database', 'Database connection timed out', 'db-timeout'],
    ['database', 'MongoDB find failed', 'db-failure'],
    ['api', 'connect ECONNREFUSED', 'refused'],
    ['api', 'read ECONNRESET', 'reset'],
    ['api', 'getaddrinfo ENOTFOUND', 'dns'],
    ['messaging', 'Kafka publish failed', 'queue'],
    ['rpc', '', 'remote'],
    ['database', '', 'db-latency'],
  ]) {
    const result = analyze(incident(type, message))
    assert.equal(result.id, expected, message)
    for (const field of ['check', 'fix', 'verify']) assert.ok(result[field].length > 25)
  }
})

test('abstains on vague, missing and ambiguous historical signals', () => {
  const item = incident(undefined, 'unexpected exception')
  assert.equal(analyze(item).strength, 'Limited evidence')
  item.trace.spans[0].message = 'HTTP 429'
  item.trace.spans.push({ ...item.trace.root, id: 'other', message: 'HTTP 503' })
  assert.equal(analyze(item).id, 'throttle')
  assert.equal(analyze(item).strength, 'Mixed signals')
  delete item.detection.spanId
  assert.equal(analyze(item).id, 'unknown')
  item.trace.spans = []
  assert.equal(analyze(item).id, 'unknown')
})

test('handled errors, stable history scope and report privacy', () => {
  const item = incident('api', 'HTTP 429 private-token')
  const root = {
    ...item.trace.root,
    id: 'caller',
    service: 'gateway',
    error: false,
    message: 'HTTP 503',
  }
  item.trace.spans[0].parent = root.id
  item.trace.root = root
  item.trace.spans.push(root)
  const earlier = { ...item, start: 100 }
  const history = [
    earlier,
    { ...earlier, service: 'other' },
    { ...earlier, critical: false },
    { ...item, start: 3000 },
    item,
  ]
  const report = analysisReport(item, history).join('\n')
  assert.match(report, /Request throttling/)
  assert.match(report, /without a recorded error/)
  assert.match(report, /1 earlier incident/)
  assert.match(report, /Suggested fix/)
  assert.doesNotMatch(report, /private-token|503/)
})

test('slow parent counts overlapping child spans once and distinguishes missing instrumentation', () => {
  const item = incident(undefined, '')
  assert.equal(analyze(item).id, 'unknown')
  for (const id of ['a', 'b']) item.trace.spans.push({ id, parent: 's', start: 1100, ms: 300 })
  const result = analyze(item)
  assert.equal(result.id, 'unattributed')
  assert.match(result.facts.join(' '), /600 ms fell outside/)
  item.trace.spans[1].start = 1500
  assert.equal(analyze(item).id, 'unknown')
})

test('recorded detector evidence maps repeated queries to a batching suggestion', () => {
  const monitor = new Monitor(0)
  const now = Date.now()
  for (let n = 0; n < 3; n++) {
    const root = {
      traceId: String(n),
      service: 'api',
      name: 'list',
      id: 'a',
      parent: '',
      ms: 650,
      error: false,
      start: now - 3000 + n * 800,
    }
    monitor.add([
      root,
      ...[0, 1, 2, 3].map((i) => ({
        ...root,
        id: String(i),
        parent: 'a',
        service: 'MongoDB',
        type: 'database',
        name: 'find',
        start: root.start + i * 150,
        ms: 150,
      })),
    ])
  }
  monitor.tick()
  const [item] = monitor.incidents
  assert.equal(item.detection.spanId, '0')
  const result = analyze(item)
  assert.equal(result.id, 'db-repeat')
  assert.match(result.facts.join(' '), /4 calls took 600 ms/)
  assert.match(result.fix, /batch/)
  delete item.detection.spanId
  assert.equal(analyze(item).id, 'db-repeat')
})
