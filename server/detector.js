const median = (values) => {
  const a = [...values].sort((x, y) => x - y)
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
}
const opKey = (s) => JSON.stringify([s.service, s.name || ''])
const endTime = (s) => s.start + s.ms
const maxOperations = 1000

export function bounds(samples) {
  if (samples.length < 20) return { limit: 400, samples: samples.length, median: null }
  const center = median(samples)
  const mad = median(samples.map((v) => Math.abs(v - center)))
  return {
    median: Math.round(center),
    samples: samples.length,
    // Six robust standard deviations, plus relative and absolute noise floors.
    limit: Math.ceil(center + Math.max(6 * 1.4826 * mad, center * 0.6, 40)),
  }
}

function pathTo(span, spans) {
  const path = [span]
  while (path.length < spans.length) {
    const parent = spans.find((p) => p.id === path[0].parent)
    if (!parent || path.includes(parent)) break
    path.unshift(parent)
  }
  return path
}

// Walk through intermediate healthy spans as well as direct callers.
export function diagnose(spans, limit = () => 400, repeats = () => 0) {
  const errors = spans.filter((s) => s.error)
  const candidates = errors.length ? errors : spans.filter((s) => s.ms >= limit(s))
  const callers = new Set()
  for (const s of candidates) for (const a of pathTo(s, spans).slice(0, -1)) callers.add(a.id)
  // Prefer repeated signals to one-off siblings. Compare latency relative to
  // each operation's own threshold so naturally slow APIs don't dominate.
  return candidates
    .filter((s) => !callers.has(s.id))
    .sort((a, b) => repeats(b) - repeats(a) || b.ms / limit(b) - a.ms / limit(a) || b.ms - a.ms)[0]
}

// Repeated calls to one operation can dominate a request even if each is
// quick. Count overlapping intervals only once, and never mix callers.
function observations(spans) {
  const groups = new Map()
  for (const s of spans) {
    if (!s.type || s.error || !s.parent) continue
    const key = JSON.stringify([s.parent, s.service, s.name])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(s)
  }
  const replacements = new Map()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.sort((a, b) => a.start - b.start)
    let until = 0,
      ms = 0
    for (const s of group) {
      ms += Math.max(0, endTime(s) - Math.max(until, s.start))
      until = Math.max(until, endTime(s))
    }
    replacements.set(group[0], { ...group[0], ms, calls: group.length })
  }
  return replacements.size ? spans.map((s) => replacements.get(s) || s) : spans
}

function evidence(t, cause, path, baseline) {
  if (path.length === 1 && !cause.type) return
  const caller = path.at(-2)?.service
  const label = cause.service + ' ' + (cause.name || 'call')
  const trigger = cause.error
    ? label +
      ' failed' +
      (cause.message && cause.message !== label + ' failed' ? ' (' + cause.message + ')' : '') +
      '.'
    : (cause.calls ? cause.calls + ' ' + label + ' calls' : label) +
      ' took ' +
      cause.ms +
      ' ms against a ' +
      baseline.limit +
      ' ms threshold.'
  const outcome = cause.error
    ? t.root.error
      ? 'The request also failed.'
      : 'The request returned without a recorded error.'
    : 'The request took ' + t.root.ms + ' ms in total.'
  const peers = new Set(
    t.spans
      .filter((s) => s.parent === cause.parent && s.service !== cause.service && s.type && !s.error)
      .map((s) => s.service),
  )
  for (const s of t.spans) if (s.error) peers.delete(s.service)
  const other = peers.size
    ? ' No errors were recorded for ' + [...peers].slice(0, 3).join(', ') + ' in this trace.'
    : ''
  return {
    caller,
    calls: cause.calls || 1,
    handled: cause.error && !t.root.error,
    detail: trigger + ' ' + outcome + other,
  }
}

function rateChange(outcomes) {
  const reference = outcomes.slice(0, -20),
    recent = outcomes.slice(-20)
  if (reference.length < 40) return null
  const p = reference.filter(Boolean).length / reference.length
  const rate = recent.filter(Boolean).length / 20
  return rate >= Math.max(0.2, p + 0.1, p + 3 * Math.sqrt((p * (1 - p)) / 20))
    ? { errors: Math.round(rate * 20), previous: Math.round(p * 100) }
    : null
}

function sampleEvents(t, cause, path) {
  return [...path].reverse().map((s) => ({
    at: endTime(s),
    service: s.service,
    ms: s.ms,
    traceId: t.id,
    kind: s === cause ? 'signal' : 'caller',
    label: s.service + (s.error ? ' reported an error' : ' completed in ' + s.ms + ' ms'),
    detail: s.message || s.name || s.service,
  }))
}

export class Detector {
  operations = new Map()
  serialize() {
    return Array.from(this.operations)
  }
  restore(rows) {
    this.operations = new Map(rows)
  }
  baselines() {
    return Array.from(this.operations, ([key, r]) => {
      const [service, operation] = JSON.parse(key)
      return { service, operation, ...bounds(r.samples) }
    })
  }

  operation(key) {
    const record = this.operations.get(key) || { samples: [], outcomes: [], signals: [], good: 0 }
    this.operations.delete(key)
    this.operations.set(key, record)
    if (this.operations.size > maxOperations) this.operations.delete(this.operations.keys().next().value)
    return record
  }

  evaluate(t, incidents, nextId) {
    const observed = observations(t.spans)
    const byOp = new Map()
    for (const span of observed) {
      const key = opKey(span)
      const current = byOp.get(key)
      if (!current) {
        const record = this.operation(key)
        byOp.set(key, { record, span, baseline: bounds(record.samples) })
      } else if (
        (span.error && !current.span.error) ||
        (span.error === current.span.error && span.ms > current.span.ms)
      ) {
        current.span = span
      }
    }
    const cause = diagnose(
      observed,
      (s) => byOp.get(opKey(s)).baseline.limit,
      (s) => {
        const record = byOp.get(opKey(s)).record
        return endTime(t.root) - record.at <= 15000 && record.signals[0]?.error === s.error
          ? record.signals.length
          : 0
      },
    )
    const changed = []
    for (const [key, { span, record: r, baseline }] of byOp) {
      const active = incidents.find((i) => !i.end && i.operation === key)
      const signal = cause && key === opKey(cause)
      const abnormal = span.error || span.ms >= baseline.limit
      if (!signal && abnormal) {
        r.good = 0
        r.signals = []
        continue
      }
      const at = endTime(t.root)
      if (r.at && at < r.at) continue
      if (at - r.at > 15000) {
        r.signals = []
        r.good = 0
        r.outcomes = []
        r.failures = []
      }
      r.at = at
      r.outcomes.push(!!(signal && cause.error))
      if (r.outcomes.length > 100) r.outcomes.shift()
      r.index = (r.index || 0) + 1
      r.failures = (r.failures || []).filter((f) => r.index - f.index < 20)
      if (!signal) {
        r.signals = []
        if (!active && !cause) {
          r.samples.push(span.ms)
          if (r.samples.length > 64) r.samples.shift()
        }
        if (active && ++r.good >= 3) {
          active.end = Math.max(at, active.start)
          active.events.push({
            at: active.end,
            kind: 'resolved',
            service: span.service,
            label: 'Service recovered',
            detail: 'Three consecutive healthy requests to ' + (span.name || span.service),
            ms: span.ms,
            traceId: t.id,
            hits: active.hits,
          })
          changed.push(active)
          r.outcomes = []
          r.failures = []
        }
        continue
      }
      r.good = 0
      if (active) {
        active.hits++
        active.last = at
        // Keep long incidents bounded while preserving the latest evidence.
        const event = {
          at,
          kind: 'impact',
          service: cause.service,
          label: active.hits + ' affected requests',
          detail: cause.message || cause.name || cause.service,
          traceId: t.id,
          ms: cause.ms,
          hits: active.hits,
        }
        const last = active.events.at(-1)
        if (last.kind === 'impact' && !Number.isInteger(Math.log2(last.hits))) active.events.pop()
        active.events.push(event)
        changed.push(active)
        continue
      }
      if (r.signals.length && r.signals[0].error !== cause.error) r.signals = []
      const path = pathTo(cause, observed)
      const observation = {
        at,
        index: r.index,
        error: cause.error,
        events: sampleEvents(t, cause, path),
      }
      r.signals.push(observation)
      if (cause.error) r.failures.push(observation)
      const burst = cause.error && rateChange(r.outcomes)
      if (!burst && r.signals.length < 3) continue
      if (burst) r.signals = r.failures
      const rule = burst
        ? 'Error rate spike'
        : cause.error
          ? 'Repeated errors'
          : baseline.median === null
            ? 'Initial latency limit'
            : 'Adaptive latency'
      const explanation = burst
        ? burst.errors + ' errors in 20 requests. The earlier error rate was ' + burst.previous + '%.'
        : cause.error
          ? 'Three consecutive requests reported errors.'
          : baseline.median === null
            ? 'Three consecutive requests reached the initial 400 ms limit.'
            : 'Three consecutive requests exceeded the learned ' + baseline.limit + ' ms limit.'
      const start = at
      const events = r.signals[0].events.map((e) => ({
        ...e,
        at: Math.min(e.at, r.signals[0].at),
        hits: 1,
      }))
      for (const [index, s] of r.signals.entries()) {
        if (index === 0) continue
        events.push({
          ...s.events[0],
          at: s.at,
          hits: index + 1,
          label: 'Anomaly repeated on request ' + (index + 1),
        })
      }
      events.push({
        at: start,
        kind: 'detected',
        service: cause.service,
        label: 'Incident detected',
        detail: explanation,
        hits: r.signals.length,
        traceId: t.id,
      })
      const incident = {
        id: nextId(),
        service: cause.service,
        operation: key,
        start,
        last: at,
        hits: r.signals.length,
        critical: cause.error,
        title: cause.service + (cause.error ? ' errors' : ' latency spike'),
        reason:
          cause.message ||
          (cause.error
            ? 'Error reported by ' + (cause.name || cause.service)
            : (cause.name || cause.service) + ' took ' + cause.ms + ' ms'),
        path: path.map((p) => p.service),
        trace: structuredClone(t),
        events: events.sort((a, b) => a.at - b.at),
        detection: {
          spanId: cause.id,
          rule,
          explanation,
          ...baseline,
          observed: cause.ms,
          evidence: evidence(t, cause, path, baseline),
          operation: cause.name || cause.service,
        },
      }
      incidents.unshift(incident)
      changed.push(incident)
      r.signals = []
    }
    return changed
  }
}
