// Node 22.15+. Preload once with --import before loading application modules.
import { isIP } from 'node:net'
import { register } from 'node:module'
import { getCallSites } from 'node:util'
import { relative, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { trace } from '@opentelemetry/api'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'

const env = process.env
const service = env.FAULTLENS_SERVICE_NAME || env.OTEL_SERVICE_NAME || 'node-api'
const root = env.FAULTLENS_SOURCE_ROOT && resolve(env.FAULTLENS_SOURCE_ROOT)
const revision = env.FAULTLENS_COMMIT_SHA || env.RAILWAY_GIT_COMMIT_SHA || env.GITHUB_SHA
const frames = new WeakMap()

function frame(file, line, fn, kind) {
  if (!root || !file || !line) return
  if (file.startsWith('file://')) file = fileURLToPath(file)
  if (!isAbsolute(file) || file === fileURLToPath(import.meta.url)) return
  const path = relative(root, file).replaceAll('\\', '/')
  if (
    isAbsolute(path) ||
    path.startsWith('../') ||
    path.length > 240 ||
    !/\.[cm]?[jt]sx?$/i.test(path) ||
    path.split('/').some((p) => p === 'node_modules' || p.startsWith('.'))
  )
    return
  return { path, line, fn: /^[\w$.<>-]{1,100}$/.test(fn || '') ? fn : '', kind }
}
function exceptionFrame(stack) {
  if (typeof stack !== 'string') return
  for (const row of stack.slice(0, 8192).split(/\r?\n/).slice(1)) {
    const m = /^\s*at (?:(?:async )?([\w.$<>]+) \()?(.+?):(\d+):\d+\)?$/.exec(row)
    const found = m && frame(m[2], Number(m[3]), m[1], 'exception')
    if (found) return found
  }
}
// Capture the application call site while the synchronous part of a driver
// call is still on the stack. The exporter runs too late to recover this.
class SourceProcessor extends BatchSpanProcessor {
  onStart(span, context) {
    super.onStart(span, context)
    if (span.kind !== 2 && span.kind !== 3) return
    try {
      for (const site of getCallSites(48, { sourceMap: true })) {
        const found = frame(site.scriptName, site.lineNumber, site.functionName, 'call')
        if (found) {
          frames.set(span, found)
          break
        }
      }
    } catch {
      /* Location capture is best effort. */
    }
  }
}
export function recordError(error) {
  if (!root) return
  try {
    const span = trace.getActiveSpan()
    if (!span?.isRecording()) return
    const found = exceptionFrame(error?.stack)
    if (found) frames.set(span, found)
    span.setStatus({ code: 2 })
  } catch {
    /* Never interfere with the application's error handler. */
  }
}
const endpoint = URL.parse(env.FAULTLENS_ENDPOINT)
const enabled = [
  'http',
  'undici',
  'express',
  'mongodb',
  'pg',
  'mysql',
  'mysql2',
  'redis',
  'ioredis',
  'memcached',
  'cassandra-driver',
  'oracledb',
  'tedious',
  'kafkajs',
  'amqplib',
  'grpc',
]
const verbs = new Set(
  'SELECT INSERT UPDATE DELETE CREATE ALTER DROP BEGIN COMMIT ROLLBACK FIND FINDONE FINDANDMODIFY AGGREGATE COUNT GETMORE DISTINCT BULKWRITE PING GET SET HGET HSET MGET MSET DEL EXISTS EXPIRE INCR LPUSH RPOP PUBLISH SUBSCRIBE SCAN AUTH CONNECT'.split(
    ' ',
  ),
)
const time = ([s, ns]) => String(BigInt(s) * 1000000000n + BigInt(ns))
const attr = (key, stringValue) => ({ key, value: { stringValue } })
const hosts = new Set()
const allowed = env.FAULTLENS_API_HOSTS?.toLowerCase()
  .split(',')
  .map((h) => h.trim())

function address(a) {
  const raw =
    a['server.address'] || a['net.peer.name'] || a['http.host'] || a['url.full'] || a['http.url']
  if (typeof raw !== 'string') return 'internal'
  const host = URL.parse(raw.includes('://') ? raw : 'https://' + raw)
    ?.hostname.toLowerCase()
    .replace(/\.$/, '')
  if (
    !host ||
    isIP(host.replace(/^\[|\]$/g, '')) ||
    !host.includes('.') ||
    /\.(lan|localhost|internal|local)$/.test(host)
  )
    return 'internal'
  if (allowed && !allowed.includes(host)) return 'other'
  if (!/^[a-z0-9.-]{1,120}$/.test(host) || (hosts.size >= 100 && !hosts.has(host))) return 'other'
  hosts.add(host)
  return host
}

// Construct a fresh OTLP span. Instrumentations can hold statements, credentials,
// message bodies, exception text and URLs. Never serialize the original span.
function project(span) {
  const a = span.attributes
  const attributes = []
  if (root) {
    let source = frames.get(span)
    try {
      if (!source)
        source = exceptionFrame(
          span.events?.find((e) => e.name === 'exception')?.attributes?.['exception.stacktrace'],
        )
    } catch {
      /* Skip unusable frames. */
    }
    if (source) {
      attributes.push(attr('code.file.path', source.path), attr('faultlens.source.kind', source.kind), {
        key: 'code.line.number',
        value: { intValue: String(source.line) },
      })
      if (source.fn) attributes.push(attr('code.function.name', source.fn))
    }
  }
  const kind = span.kind + 1
  const db = a['db.system.name'] || a['db.system']
  const messaging = a['messaging.system']
  const rpc = a['rpc.system.name'] || a['rpc.system']
  const verb = a['http.request.method'] || a['http.method']
  const status = Number(a['http.response.status_code'] || a['http.status_code'])
  const token = (value) =>
    typeof value === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : ''
  let name = 'internal'
  if (db) {
    const op = a['db.operation.name'] || a['db.operation'] || span.name.split(/[ .:]/)[0]
    name = verbs.has(String(op).toUpperCase()) ? op.toUpperCase() : 'query'
    attributes.push(attr('db.system.name', token(db) || 'database'), attr('db.operation.name', name))
  } else if (messaging) {
    name = token(a['messaging.operation.type'] || a['messaging.operation']) || 'message'
    attributes.push(
      attr('messaging.system', token(messaging) || 'queue'),
      attr('messaging.operation.type', name),
    )
  } else if (rpc) {
    name = token(a['rpc.method']) || 'call'
    attributes.push(
      attr('rpc.system.name', token(rpc) || 'rpc'),
      attr('rpc.method', name),
      attr('rpc.service', token(a['rpc.service'])),
    )
  } else if (verb || kind === 2 || kind === 3) {
    name = /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(verb) ? verb : 'HTTP'
    if (kind === 3) {
      const host = address(a)
      attributes.push(attr('server.address', host), attr('http.request.method', name))
      if (/^api(?:-eu|-ap)?\.cloudinary\.com$/.test(host)) {
        const action = /\/(upload|destroy|rename|explicit|tags|resources|ping)\/?$/.exec(
          URL.parse(a['url.full'] || a['http.url'])?.pathname,
        )?.[1]
        if (action) attributes.push(attr('faultlens.action', action))
      }
    } else if (kind === 2 && typeof a['http.route'] === 'string') {
      name += ' ' + a['http.route'].slice(0, 120)
    }
    if (Number.isInteger(status) && status >= 100 && status < 600)
      attributes.push({ key: 'http.response.status_code', value: { intValue: String(status) } })
  }
  const { traceId, spanId } = span.spanContext()
  const failed = span.status.code === 2 || status >= 500 || (kind === 3 && status >= 400)
  return {
    traceId,
    spanId,
    parentSpanId: span.parentSpanContext?.spanId,
    kind,
    name,
    attributes,
    startTimeUnixNano: time(span.startTime),
    endTimeUnixNano: time(span.endTime),
    status: failed
      ? { code: 2, message: status >= 400 && status <= 599 ? 'HTTP ' + status : 'Operation failed' }
      : { code: 0 },
  }
}

function start() {
  if (env.FAULTLENS_ENABLED === 'false' || env.OTEL_SDK_DISABLED === 'true') return
  const key = env.FAULTLENS_KEY
  if (
    !key?.trim() ||
    !endpoint ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash ||
    !(
      endpoint.protocol === 'https:' ||
      (endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
    )
  ) {
    console.warn('FaultLens disabled. Check FAULTLENS_KEY and FAULTLENS_ENDPOINT.')
    return
  }
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url)
  const previous = env.OTEL_NODE_ENABLED_INSTRUMENTATIONS
  env.OTEL_NODE_ENABLED_INSTRUMENTATIONS =
    enabled.filter((name) => !previous || previous.split(',').includes(name)).join(',') || 'none'
  let instrumentations
  try {
    instrumentations = getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-undici': {
        ignoreRequestHook: (req) =>
          String(req.origin) === endpoint.origin && req.path === endpoint.pathname + endpoint.search,
      },
      '@opentelemetry/instrumentation-express': {
        ignoreLayersType: ['middleware', 'router', 'request_handler'],
      },
    })
  } finally {
    if (previous === undefined) delete env.OTEL_NODE_ENABLED_INSTRUMENTATIONS
    else env.OTEL_NODE_ENABLED_INSTRUMENTATIONS = previous
  }
  let retryAt = 0
  async function send(spans) {
    if (Date.now() < retryAt) return
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', 'x-faultlens-key': key },
      body: JSON.stringify({
        resourceSpans: [
          {
            resource: {
              attributes: [
                attr('service.name', service),
                ...(root && /^[a-f\d]{40}$/i.test(revision || '')
                  ? [attr('vcs.ref.head.revision', revision)]
                  : []),
              ],
            },
            scopeSpans: [{ scope: { name: 'faultlens.node' }, spans: spans.map(project) }],
          },
        ],
      }),
    })
    await response.body?.cancel()
    if (response.status === 429) retryAt = Date.now() + 60000
    if (!response.ok) throw Error('Export failed')
  }
  const exporter = {
    export(spans, done) {
      send(spans).then(
        () => done({ code: 0 }),
        () => {
          retryAt = Math.max(retryAt, Date.now() + 5000)
          console.warn('FaultLens export failed. Check the endpoint, key and ingestion limits.')
          done({ code: 1 })
        },
      )
    },
    async shutdown() {},
  }
  const delay = env.OTEL_BSP_SCHEDULE_DELAY
  try {
    env.OTEL_BSP_SCHEDULE_DELAY ??= '250'
    const provider = new NodeSDK({
      serviceName: service,
      autoDetectResources: false,
      metricReaders: [],
      logRecordProcessors: [],
      instrumentations,
      ...(root
        ? {
            spanProcessors: [
              new SourceProcessor({
                exporter,
                scheduledDelayMillis: Number(env.OTEL_BSP_SCHEDULE_DELAY) || 250,
                maxQueueSize: Number(env.OTEL_BSP_MAX_QUEUE_SIZE) || undefined,
                maxExportBatchSize: Number(env.OTEL_BSP_MAX_EXPORT_BATCH_SIZE) || undefined,
                exportTimeoutMillis: Number(env.OTEL_BSP_EXPORT_TIMEOUT) || undefined,
              }),
            ],
          }
        : { traceExporter: exporter }),
    })
    provider.start()
    process.once('beforeExit', () => shutdown().catch(() => {}))
    return provider
  } finally {
    if (delay === undefined) delete env.OTEL_BSP_SCHEDULE_DELAY
  }
}
let closing
export function shutdown() {
  return (closing ??= sdk?.shutdown() ?? Promise.resolve())
}
export const sdk = start()
