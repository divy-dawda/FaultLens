// FaultLens Express connector for Node.js 22+. Server-side only.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { errorMonitor } from 'node:events'
import { isIP } from 'node:net'

const cloudinary = /^api(?:-eu|-ap)?\.cloudinary\.com$/
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const method = (value) => (methods.has(value) ? value : 'HTTP')
const commands = new Set([
  'find',
  'aggregate',
  'getMore',
  'count',
  'distinct',
  'insert',
  'update',
  'delete',
  'findAndModify',
  'bulkWrite',
  'createIndexes',
  'listIndexes',
  'commitTransaction',
  'abortTransaction',
  'create',
  'drop',
  'listCollections',
  'ping',
])
const attribute = (key, stringValue) => ({ key, value: { stringValue } })
const id = (size) => randomBytes(size).toString('hex')
const started = process.hrtime.bigint()
const epoch = BigInt(Date.now()) * 1000000n
const now = () => String(epoch + process.hrtime.bigint() - started)

// One bounded OTLP JSON batch per response. Children always travel with their request.
function requestTrace(service) {
  const traceId = id(16)
  const root = { traceId, spanId: id(8), startTimeUnixNano: now(), kind: 2 }
  const groups = new Map([[service, [root]]])
  const pending = new Map()
  let count = 1
  return {
    pending,
    start(target, name, attributes) {
      if (root.endTimeUnixNano || count >= 128) return
      count++
      const span = {
        traceId,
        spanId: id(8),
        parentSpanId: root.spanId,
        kind: 3,
        startTimeUnixNano: now(),
        name,
        attributes,
      }
      return (failure) => {
        if (root.endTimeUnixNano || span.endTimeUnixNano) return
        span.endTimeUnixNano = now()
        if (failure) span.status = { code: 2, message: failure }
        if (!groups.has(target)) groups.set(target, [])
        groups.get(target).push(span)
      }
    },
    finish(name, failure) {
      root.endTimeUnixNano = now()
      root.name = name
      if (failure) root.status = { code: 2, message: failure }
      for (const cancel of pending.values()) cancel()
      pending.clear()
      const resourceSpans = Array.from(groups, ([target, spans]) => ({
        resource: { attributes: [attribute('service.name', target)] },
        scopeSpans: [{ scope: { name: 'faultlens.express' }, spans }],
      }))
      groups.clear()
      return JSON.stringify({ resourceSpans })
    },
  }
}

function monitorMongo(connection, context, cleanup) {
  let attached
  function attach() {
    const client = connection.getClient?.() ?? connection
    if (client === attached) return
    detach()
    attached = client
    client.on('commandStarted', start)
    client.on('commandSucceeded', success)
    client.on('commandFailed', failure)
  }
  function detach() {
    attached?.off('commandStarted', start)
    attached?.off('commandSucceeded', success)
    attached?.off('commandFailed', failure)
  }
  // Key by driver request ID. Concurrent commands may complete in any order.
  const active = new Map()
  function start({ commandName, requestId }) {
    const trace = context.getStore()
    if (!trace || !commands.has(commandName)) return
    const end = trace.start('MongoDB', commandName, [
      attribute('db.system.name', 'mongodb'),
      attribute('db.operation.name', commandName),
    ])
    if (!end) return
    trace.pending.set(requestId, () => active.delete(requestId))
    active.set(requestId, (failed) => {
      active.delete(requestId)
      trace.pending.delete(requestId)
      end(failed ? 'MongoDB ' + commandName + ' failed' : undefined)
    })
  }
  function success({ requestId, reply }) {
    active.get(requestId)?.(reply?.writeErrors?.length || reply?.writeConcernError)
  }
  function failure({ requestId }) {
    active.get(requestId)?.(true)
  }
  if (connection.getClient) connection.on('open', attach)
  if (!connection.getClient || connection.getClient()) attach()
  cleanup.push(() => {
    connection.off('open', attach)
    detach()
    active.clear()
  })
}

function monitorHttp(context, hosts, cleanup) {
  // Omitting apiHosts discovers public hostnames. An explicit list keeps the
  // original restricted mode (Cloudinary plus the listed hosts).
  const allowed = hosts && new Set(hosts.map((host) => host.toLowerCase()))
  const discovered = new Set()
  function start(request, host) {
    const trace = context.getStore()
    if (!trace || !host) return
    host = host.toLowerCase().replace(/\.$/, '')
    const media = cloudinary.test(host)
    if (!media && allowed && !allowed.has(host)) return
    if (!media && !allowed) {
      if (
        isIP(host.replace(/^\[|\]$/g, '')) ||
        !host.includes('.') ||
        /\.(local|internal|localhost|lan)$/.test(host)
      ) {
        host = 'internal'
      } else if (
        !/^[a-z0-9.-]{1,120}$/.test(host) ||
        (discovered.size >= 100 && !discovered.has(host))
      ) {
        host = 'other'
      } else discovered.add(host)
    }
    const verb = method(request.method)
    // Only allow known action names. Never export paths, query strings or headers.
    const action =
      media &&
      /\/(upload|destroy|rename|explicit|tags|resources|ping)\/?(?:\?|$)/.exec(request.path)?.[1]
    return trace.start(media ? 'Cloudinary' : host, action ? verb + ' ' + action : verb, [
      attribute('server.address', host),
      attribute('http.request.method', verb),
      ...(media || !allowed ? [] : [attribute('peer.service', host)]),
      ...(action ? [attribute('faultlens.action', action)] : []),
    ])
  }
  function listen(name, handler) {
    const events = channel(name)
    events.subscribe(handler)
    cleanup.push(() => events.unsubscribe(handler))
  }
  const status = (code) => (code >= 400 ? 'HTTP ' + code : undefined)
  listen('http.client.request.start', ({ request }) => {
    const end = start(request, request.host)
    if (!end) return
    request.once(errorMonitor, () => end('Connection failed'))
    request.once('response', (response) => {
      response.once('end', () => end(status(response.statusCode)))
      response.once('aborted', () => end('Response interrupted'))
    })
    request.once('close', () => end('Connection closed'))
  })
  const calls = new WeakMap()
  listen('undici:request:create', ({ request }) => {
    if (!context.getStore()) return
    const end = start(request, URL.parse(request.origin)?.hostname)
    if (end) calls.set(request, end)
  })
  listen('undici:request:headers', ({ request, response }) =>
    calls.get(request)?.(status(response.statusCode)),
  )
  listen('undici:request:error', ({ request }) => calls.get(request)?.('Connection failed'))
}

export function connectFaultLens(
  app,
  {
    service = process.env.OTEL_SERVICE_NAME || 'express-api',
    key = process.env.FAULTLENS_KEY,
    endpoint = process.env.FAULTLENS_ENDPOINT,
    mongo,
    apiHosts,
    mounts = [],
  } = {},
) {
  const url = URL.parse(endpoint)
  if (
    !key ||
    !url ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
  ) {
    console.warn('FaultLens disabled. Check the ingestion key and HTTPS endpoint.')
    return
  }
  const context = new AsyncLocalStorage()
  const cleanup = []
  if (mongo) monitorMongo(mongo, context, cleanup)
  monitorHttp(context, apiHosts, cleanup)
  let enabled = true,
    inFlight = 0,
    retryAt = 0
  async function send(body) {
    inFlight++
    try {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json', 'x-faultlens-key': key },
        body,
      })
      await response.body?.cancel()
      if (response.status === 429) retryAt = Date.now() + 60000
      if (!response.ok) throw Error()
    } catch {
      retryAt = Math.max(retryAt, Date.now() + 5000)
      console.warn('FaultLens export failed. Check the endpoint, key and ingestion limits.')
    } finally {
      inFlight--
    }
  }
  app.use((req, res, next) => {
    if (!enabled || Date.now() < retryAt || inFlight >= 16) return next()
    const trace = requestTrace(service)
    function finish() {
      res.off('finish', finish)
      res.off('close', finish)
      const prefix = mounts.includes(req.baseUrl) ? req.baseUrl : ''
      const route = typeof req.route?.path === 'string' ? prefix + req.route.path : 'unmatched'
      const failure = !res.writableFinished
        ? 'Request interrupted'
        : res.statusCode >= 500
          ? 'HTTP ' + res.statusCode
          : undefined
      const body = trace.finish(method(req.method) + ' ' + route, failure)
      if (enabled && inFlight < 16 && Date.now() >= retryAt) context.exit(() => void send(body))
    }
    res.once('finish', finish)
    res.once('close', finish)
    context.run(trace, next)
  })
  return () => {
    enabled = false
    for (const remove of cleanup) remove()
    context.disable()
  }
}
