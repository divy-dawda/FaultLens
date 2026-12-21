import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Monitor } from '../server/monitor.js'
import { Database } from '../server/storage.js'
import { bounds } from '../server/detector.js'
import { analyze } from '../src/diagnosis.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'faultlens-test-'))
  let db
  t.after(() => {
    db?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return () => {
    db?.close()
    db = new Database(join(dir, 'db.sqlite'))
    return db
  }
}
function requests() {
  let id = 0
  const now = Date.now()
  return (monitor, ms = 40, error = false, name = 'read', evaluate = true) => {
    const n = ++id
    const start = now - 40000 + n * 250
    const base = { traceId: String(n), error, message: error ? 'Dependency failed' : '' }
    const spans = [
      { ...base, name: 'GET /' + name, service: 'API', id: 'a', parent: '', ms: ms + 20, start },
      { ...base, name, service: 'Cache', id: 'b', parent: 'a', ms, start: start + 10 },
    ]
    monitor.add(spans)
    if (evaluate) monitor.tick(Date.now() + 1000)
    return spans
  }
}

test('SQLite restores learned limits, partial runs, evidence, replay, recovery and increasing IDs', (t) => {
  const open = fixture(t)
  const send = requests()
  let db = open()
  db.fault = 'drift'
  let m = new Monitor(0, db, 'demo')
  for (let n = 0; n < 30; n++) send(m, 38 + (n % 5))
  send(m, 210)
  send(m, 215)
  const pending = send(m, 225, false, 'read', false)
  assert.equal(m.incidents.length, 0)
  db = open()
  assert.equal(db.fault, 'drift')
  assert.equal(new Monitor(0, db, 'local').traces.size, 0)
  m = new Monitor(0, db, 'demo')
  m.tick(Date.now() + 1000)
  const [i] = m.incidents
  assert.equal(i.id, 'INC-001')
  assert.equal(i.service, 'Cache')
  assert.equal(i.detection.rule, 'Adaptive latency')
  assert.equal(i.detection.median, 40)
  assert.equal(i.detection.limit, 80)
  assert.equal(i.hits, 3)
  assert.deepEqual(
    i.events.map((e) => e.kind),
    ['signal', 'caller', 'signal', 'signal', 'detected'],
  )
  assert.equal(i.events.at(-1).traceId, i.trace.id)
  for (let n = 0; n < 16; n++) send(m, 225)
  assert.equal(i.hits, 19)
  assert.ok(i.events.length < 15)
  assert.equal(i.events.at(-1).hits, 19)
  m = new Monitor(0, open(), 'demo')
  m.add(pending)
  m.tick(Date.now() + 1000)
  assert.equal(m.incidents[0].hits, 19)
  assert.equal(analyze(m.incidents[0]).id, 'cache')
  assert.match(analyze(m.incidents[0]).facts.join(' '), /median was 40 ms/)
  assert.equal(m.traces.size, 49)
  for (let n = 0; n < 4; n++) send(m, 40, false, 'different')
  assert.equal(m.incidents[0].end, undefined)
  for (let n = 0; n < 3; n++) send(m)
  assert.ok(m.incidents[0].end)
  for (let n = 0; n < 3; n++) send(m, 40, true)
  assert.equal(m.incidents[0].id, 'INC-002')
  m.tick(Date.now() + 1900000)
  m = new Monitor(0, open(), 'demo')
  assert.equal(m.traces.size, 0)
  assert.equal(m.incidents.length, 2)
  const timeline = m.incidents[1].events
  assert.equal(timeline.at(-1).kind, 'resolved')
  assert.equal(timeline.at(-1).hits, 19)
  assert.ok(timeline.every((e, n) => !n || e.at >= timeline[n - 1].at))
  assert.equal(m.incidents[1].trace.root.service, 'API')
})
test('isolated spikes do not skew a stable baseline or trigger on another operation', () => {
  const send = requests(),
    m = new Monitor(0)
  assert.equal(bounds([120]).limit, 400)
  for (let n = 0; n < 25; n++) send(m)
  send(m, 270)
  send(m)
  send(m, 260)
  send(m)
  for (let n = 0; n < 25; n++) send(m, 270, false, 'batch')
  assert.equal(m.incidents.length, 0)
  const cache = m.detector.baselines().filter((s) => s.service === 'Cache')
  assert.equal(cache.find((b) => b.operation === 'read').limit, 80)
  assert.ok(cache.find((b) => b.operation === 'batch').limit > 400)
})
test('intermittent errors are detected against a healthy historical error rate', () => {
  const send = requests(),
    m = new Monitor(0)
  for (let n = 0; n < 65; n++) send(m)
  for (let n = 0; n < 16; n++) send(m, 40, n % 4 === 3)
  assert.equal(m.incidents.length, 1)
  assert.equal(m.incidents[0].detection.rule, 'Error rate spike')
  assert.equal(m.incidents[0].hits, 4)
  assert.match(m.incidents[0].detection.explanation, /4 errors in 20/)
})
test('a failed SQLite transaction rolls back instead of partially saving a batch', (t) => {
  const db = fixture(t)()
  assert.throws(
    () =>
      db.transaction(() => {
        db.saveDetector.run('local', '{}')
        throw Error('interrupted')
      }),
    /interrupted/,
  )
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM detector').get().n, 0)
})
