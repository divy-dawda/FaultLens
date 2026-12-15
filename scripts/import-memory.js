// One-time bridge for a still-running in-memory FaultLens 0.1 server.
import { existsSync } from 'node:fs'
import WebSocket from 'ws'
import { once } from 'node:events'
import { Database } from '../server/storage.js'
import { diagnose } from '../server/detector.js'
const file = process.env.FAULTLENS_DB || 'data/faultlens.sqlite'
if (existsSync(file)) throw Error('Destination already exists')
const frames = []
for (const source of ['demo', 'local']) {
  const socket = new WebSocket('ws://127.0.0.1:' + (process.env.PORT || 4173) + '/live?source=' + source)
  const [data] = await once(socket, 'message')
  socket.close()
  const frame = JSON.parse(data)
  if (frame.baselines) throw Error('Expected an in-memory 0.1 server')
  frames.push({ source, ...frame })
}

const db = new Database(file)
for (const frame of frames) {
  const { source, incidents, traces } = frame
  db.ingest(
    source,
    traces.reverse().map((t) => ({ ...t, evaluated: true })),
  )
  db.transaction(() => {
    let sequence = 0
    for (const i of incidents) {
      const span = diagnose(i.trace.spans) || i.trace.root
      i.operation = JSON.stringify([span.service, span.name || ''])
      i.detection = {
        rule: 'Imported incident',
        explanation:
          'The original detector used three repeated errors or delays of 400 ms. Replay uses the saved evidence trace and incident timestamps only.',
        samples: 0,
        limit: 400,
        median: null,
        observed: span.ms,
        operation: span.name || span.service,
      }
      const evidence = { service: i.service, traceId: i.trace.id }
      i.events = i.trace.spans
        .map((s) => ({
          ...evidence,
          service: s.service,
          at: s.start + s.ms,
          kind: s === span ? 'signal' : 'caller',
          label: s.service + (s.error ? ' reported an error' : ' completed in ' + s.ms + ' ms'),
          detail: s.message || s.name,
          ms: s.ms,
          hits: 3,
        }))
        .sort((a, b) => a.at - b.at)
      i.events.push({
        ...evidence,
        at: i.events.at(-1).at,
        kind: 'detected',
        label: 'Incident detected',
        detail: 'Imported evidence trace',
        hits: 3,
      })
      if (i.hits > 3)
        i.events.push({
          ...evidence,
          at: Math.max(i.last, i.events.at(-1).at),
          kind: 'impact',
          label: i.hits + ' affected requests',
          detail: 'Last recorded impact · original evidence trace',
          hits: i.hits,
        })
      if (i.end)
        i.events.push({
          ...evidence,
          at: Math.max(i.end, i.events.at(-1).at),
          kind: 'resolved',
          label: 'Service recovered',
          detail: 'Recorded recovery · original evidence trace',
          hits: i.hits,
        })
      db.saveIncident.run(source, i.id, i.start, JSON.stringify(i))
      sequence = Math.max(sequence, Number(i.id.slice(4)))
    }
    db.saveDetector.run(source, JSON.stringify({ sequence, operations: [] }))
  })
  if (source === 'demo') db.fault = frame.fault
  console.log(source, traces.length, 'traces and', incidents.length, 'incidents imported')
}
db.close()
