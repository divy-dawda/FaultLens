import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { trace, ROOT_CONTEXT, SpanStatusCode, SpanKind } from '@opentelemetry/api'
import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

const gateway = 'API Gateway'
const paths = [
  ['Products', 'Redis', 'GET /products', 'GET catalog'],
  ['Orders', 'Payments', 'POST /checkout', 'POST /charge'],
  ['Users', 'PostgreSQL', 'GET /users/me', 'SELECT user'],
]
const pick = () => (Math.random() < 0.38 ? 0 : Math.random() < 0.5 ? 1 : 2)
export const scenarios = {
  payment: { service: 'Payments', message: 'Payment endpoint returned HTTP 503', ms: 460 },
  cache: { service: 'Redis', ms: 720, slow: true },
  drift: { service: 'Redis', ms: 235, slow: true },
  database: { service: 'PostgreSQL', message: 'Database connection timed out', ms: 1050 },
}
const hex = (size) => randomBytes(size).toString('hex')
const duration = (profile, scale = 1) =>
  Math.round(((profile?.ms || 15) + Math.random() * (profile ? 120 : 55)) * scale)

// Preload simulated history. Only live HTTP requests drive detection.
function seed(monitor) {
  for (let sec = 1800, now = Date.now(); sec >= 1; sec--) {
    const rate = 12 + 2 * Math.sin(sec / 31) + 1.4 * Math.sin(sec / 7) + Math.random() * 2
    const scale = 1 + 0.27 * Math.sin(sec / 27) + 0.16 * Math.cos(sec / 9)
    for (let n = 0; n < rate; n++) {
      const [middle, leaf, route, action] = paths[pick()]
      const bad = leaf === 'Payments' && (sec < 80 || Math.random() < 0.04 + 0.04 * Math.sin(sec / 32))
      const ms = duration(bad ? scenarios.payment : null, scale)
      const start = now - sec * 1000 + Math.floor((n * 1000) / rate)
      const root = hex(8),
        child = hex(8),
        base = { traceId: hex(16), error: bad, message: '' }
      monitor.add(
        [
          { ...base, id: root, parent: '', service: gateway, name: route, start, ms: ms + 56 },
          {
            ...base,
            id: child,
            parent: root,
            service: middle,
            name: route,
            start: start + 12,
            ms: ms + 32,
          },
          { ...base, id: hex(8), parent: child, service: leaf, name: action, start: start + 24, ms },
        ],
        true,
      )
    }
  }
}

export async function startDemo(
  monitor,
  url,
  seedHistory = true,
  savedFault,
  internal,
  hasViewer = () => true,
) {
  if (seedHistory) {
    seed(monitor)
    monitor.database?.ingest(monitor.source, monitor.traces.values())
  }
  const addresses = new Map(),
    providers = [],
    servers = []
  const state = { fault: savedFault ?? (seedHistory ? 'payment' : 'none') }
  let running = true
  for (const service of [gateway, ...paths.flatMap((row) => row.slice(0, 2))]) {
    const provider = new BasicTracerProvider({
      resource: resourceFromAttributes({ 'service.name': service }),
      spanProcessors: [
        new SimpleSpanProcessor(
          new OTLPTraceExporter({ url, headers: internal ? { 'x-demo-token': internal } : {} }),
        ),
      ],
    })
    providers.push(provider)
    const tracer = provider.getTracer('faultlens-demo')
    const server = http.createServer(async (req, res) => {
      const [middle, leaf, route, action] = paths[Number(req.url.slice(1))] || paths[0]
      const [, traceId, spanId] = req.headers.traceparent?.split('-') || []
      const parent = traceId
        ? trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags: 1, isRemote: true })
        : ROOT_CONTEXT
      const span = tracer.startSpan(service === leaf ? action : route, { kind: SpanKind.SERVER }, parent)
      try {
        if (service === leaf) {
          const scenario = scenarios[state.fault]
          const profile = scenario?.service === service ? scenario : null
          await delay(duration(profile))
          if (profile && !profile.slow) throw Error(profile.message)
        } else {
          await delay(8 + Math.random() * 32)
          const ctx = span.spanContext(),
            next = service === gateway ? middle : leaf
          const response = await fetch(addresses.get(next) + req.url, {
            headers: { traceparent: '00-' + ctx.traceId + '-' + ctx.spanId + '-01' },
            signal: AbortSignal.timeout(3000),
          })
          await response.text()
          if (!response.ok) throw Error(next + ' returned HTTP ' + response.status)
        }
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
        res.statusCode = 503
      } finally {
        span.end()
        res.end()
      }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    addresses.set(service, 'http://127.0.0.1:' + server.address().port)
    servers.push(server)
  }
  function traffic() {
    if (!running) return
    if (!hasViewer()) {
      setTimeout(traffic, 1000)
      return
    }
    fetch(addresses.get(gateway) + '/' + pick())
      .then((r) => r.text())
      .catch(() => {})
    setTimeout(traffic, 42 + Math.random() * 75)
  }
  traffic()
  state.close = async () => {
    running = false
    await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))))
    await Promise.all(providers.map((p) => p.shutdown()))
  }
  return state
}
