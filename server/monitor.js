import { dependency, linkedTrace } from './dependencies.js'
import { Detector } from './detector.js'
import { buildInfo, codeLocation } from './code.js'
export { diagnose } from './detector.js'
const clean = (v) => (typeof v === 'string' ? v.slice(0, 160) : '')
const p95 = (a) => a.sort((x, y) => x - y)[Math.ceil(a.length * 0.95) - 1] || 0
export function decode(payload) {
  const spans = []
  for (const resource of payload.resourceSpans) {
    const build = buildInfo(resource.resource?.attributes)
    const service =
      clean(resource.resource?.attributes?.find((a) => a.key === 'service.name')?.value?.stringValue) ||
      'unknown'
    for (const scope of resource.scopeSpans)
      for (const s of scope.spans) {
        const start = Number(s.startTimeUnixNano) / 1e6,
          end = Number(s.endTimeUnixNano) / 1e6
        if (
          !/^[0-9a-f]{32}$/i.test(s.traceId) ||
          !/^[0-9a-f]{16}$/i.test(s.spanId) ||
          !Number.isFinite(start + end) ||
          start < 0 ||
          end < start ||
          end > Date.now() + 60000
        )
          throw Error('Invalid span')
        spans.push({
          service,
          traceId: s.traceId,
          id: s.spanId,
          parent: clean(s.parentSpanId),
          start: Math.floor(start),
          ms: Math.max(1, Math.round(end - start)),
          name: clean(s.name),
          server: s.kind === 2 || s.kind === 'SPAN_KIND_SERVER',
          error: s.status?.code === 2 || s.status?.code === 'STATUS_CODE_ERROR',
          message: clean(s.status?.message),
          source: codeLocation(s, service, build),
          ...dependency(s),
        })
      }
  }
  return spans
}

function stats(items, ms) {
  return [
    (items.length * 1000) / ms,
    (items.filter((s) => s.error).length * 100) / (items.length || 1),
    p95(items.map((s) => s.ms)),
  ]
}
export class Monitor {
  constructor(settleMs = 350, database = null, source = 'local') {
    this.settleMs = settleMs
    this.database = database
    this.source = source
    database?.restore(this)
  }
  traces = new Map()
  incidents = []
  sequence = 0
  detector = new Detector()

  add(spans, seed = false) {
    const updates = new Map(),
      expired = []
    for (const s of spans) {
      const previous = updates.get(s.traceId) || this.traces.get(s.traceId)
      const t = previous
        ? { ...previous, spans: [...previous.spans] }
        : { id: s.traceId, spans: [], seed, evaluated: seed }
      if (t.spans.length >= 128 || t.spans.some((item) => item.id === s.id)) continue
      t.spans.push(s)
      if (!t.root || !s.parent || (t.root.parent && s.start < t.root.start)) t.root = s
      t.updated = Date.now()
      updates.set(t.id, t)
    }
    let overflow = this.traces.size - 60000
    for (const id of updates.keys()) if (!this.traces.has(id)) overflow++
    if (overflow > 0) {
      for (const id of this.traces.keys()) {
        if (updates.has(id)) continue
        expired.push(id)
        if (--overflow <= 0) break
      }
    }
    if (!seed && updates.size) this.database?.ingest(this.source, updates.values(), expired)
    for (const id of expired) this.traces.delete(id)
    for (const [id, t] of updates) this.traces.set(id, t)
  }

  tick(now = Date.now()) {
    const expired = [],
      ready = [],
      changed = new Set(),
      removed = []
    for (const [id, t] of this.traces) {
      if (t.root.start < now - 1800000) {
        this.traces.delete(id)
        expired.push(id)
      } else if (
        !t.evaluated &&
        !t.root.parent &&
        now - t.updated >= this.settleMs &&
        // A video upload can spend more than a minute in the external API.
        t.root.start + t.root.ms >= now - 60000
      ) {
        ready.push(t)
      }
    }
    ready.sort((a, b) => a.root.start + a.root.ms - b.root.start - b.root.ms)
    for (const t of ready) {
      const updates = this.detector.evaluate(
        linkedTrace(t),
        this.incidents,
        () => 'INC-' + String(++this.sequence).padStart(3, '0'),
      )
      for (const item of updates) changed.add(item)
      t.evaluated = true
    }
    if (changed.size) {
      let closed = 0
      this.incidents = this.incidents.filter((i) => {
        if (!i.end || ++closed <= 60) return true
        removed.push(i)
        return false
      })
    }
    this.database?.checkpoint(
      this,
      ready.map((t) => t.id),
      expired,
      changed,
      removed,
    )
  }

  snapshot(minutes, now = Date.now()) {
    const width = minutes * 60000,
      recent = [],
      previous = [],
      services = new Map(),
      latest = new Map(),
      links = new Map()
    for (const raw of this.traces.values()) {
      const age = now - raw.root.start
      if (age < 0 || age >= 2 * width) continue
      if (age >= width) {
        previous.push(raw.root)
        continue
      }
      const t = linkedTrace(raw)
      recent.push(t)
      for (const s of t.spans) {
        if (!services.has(s.service)) services.set(s.service, { times: [], errors: 0 })
        const summary = services.get(s.service)
        summary.times.push(s.ms)
        if (s.type) summary.type = s.type
        else if (this.source === 'demo') {
          if (s.service === 'Redis') summary.type = 'cache'
          if (s.service === 'PostgreSQL') summary.type = 'database'
          if (s.service === 'Payments') summary.type = 'api'
        }
        if (s.category) summary.category = s.category
        if (s.error) summary.errors++
        if (age < 10000) {
          if (!latest.has(s.service)) latest.set(s.service, [])
          latest.get(s.service).push(s.ms)
        }
        const parent = t.spans.find((p) => p.id === s.parent)
        if (s.type || (parent && parent.service !== s.service)) {
          const calls = (summary.calls ??= {
            times: [],
            errors: 0,
            last: 0,
            callers: new Set(),
            operations: new Map(),
          })
          calls.times.push(s.ms)
          calls.last = Math.max(calls.last, s.start + s.ms)
          if (parent && parent.service !== s.service) calls.callers.add(parent.service)
          if (s.error) calls.errors++
          const op = calls.operations.get(s.name) || { name: s.name, count: 0, errors: 0, times: [] }
          op.count++
          op.times.push(s.ms)
          if (s.error) op.errors++
          calls.operations.set(s.name, op)
        }
        if (parent && parent.service !== s.service) {
          const pair = [parent.service, s.service]
          links.set(JSON.stringify(pair), pair)
        }
      }
    }
    recent.sort((a, b) => b.root.start - a.root.start)
    const buckets = Array.from({ length: 36 }, () => [])
    for (const t of recent) buckets[Math.floor(((t.root.start - now + width) * 36) / width)].push(t.root)
    const active = this.incidents.filter((i) => !i.end)
    return {
      minutes,
      now,
      count: recent.length,
      baselines: this.detector.baselines(),
      metrics: stats(
        recent.map((t) => t.root),
        width,
      ),
      previous: stats(previous, width),
      history: buckets.map((b) => stats(b, width / 36)),
      services: Array.from(services, ([name, { times, errors, type, category, calls }]) => ({
        name,
        type,
        category,
        calls: calls && {
          ms: p95(calls.times),
          count: calls.times.length,
          errors: calls.errors,
          last: calls.last,
          callers: [...calls.callers].sort(),
          operations: [...calls.operations.values()]
            .sort((a, b) => b.errors - a.errors || b.count - a.count)
            .slice(0, 8)
            .map(({ times, ...op }) => ({ ...op, ms: p95(times) })),
        },
        errors,
        ms: p95(times),
        liveMs: latest.has(name) ? p95(latest.get(name)) : null,
        count: times.length,
        state: active.some((i) => i.service === name && i.critical)
          ? 'down'
          : active.some((i) => i.path.includes(name))
            ? 'degraded'
            : 'healthy',
      })),
      links: Array.from(links.values()),
      incidents: this.incidents,
      traces: recent.slice(0, 100),
    }
  }
}
