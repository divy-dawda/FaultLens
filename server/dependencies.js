import { isIP } from 'node:net'

const databases = new Map(
  Object.entries({
    mongodb: 'MongoDB',
    postgresql: 'PostgreSQL',
    postgres: 'PostgreSQL',
    mysql: 'MySQL',
    mariadb: 'MariaDB',
    sqlite: 'SQLite',
    oracle: 'Oracle',
    mssql: 'SQL Server',
    'microsoft.sql_server': 'SQL Server',
    cassandra: 'Cassandra',
    elasticsearch: 'Elasticsearch',
    dynamodb: 'DynamoDB',
    'aws.dynamodb': 'DynamoDB',
    redis: 'Redis',
    memcached: 'Memcached',
  }),
)
const providers = new Map(
  Object.entries({
    'api.stripe.com': ['Stripe', 'Payments'],
    'api.razorpay.com': ['Razorpay', 'Payments'],
    'api-m.paypal.com': ['PayPal', 'Payments'],
    'api.paypal.com': ['PayPal', 'Payments'],
    'api-m.sandbox.paypal.com': ['PayPal Sandbox', 'Payments'],
    'api.openai.com': ['OpenAI', 'AI'],
    'generativelanguage.googleapis.com': ['Gemini', 'AI'],
    'api.anthropic.com': ['Anthropic', 'AI'],
    'api.github.com': ['GitHub', 'Developer tools'],
    'api.brevo.com': ['Brevo', 'Email'],
    'api.sendgrid.com': ['SendGrid', 'Email'],
    'api.twilio.com': ['Twilio', 'Messaging'],
    'storage.googleapis.com': ['Google Cloud Storage', 'Storage'],
  }),
)

function identify(host) {
  if (/^api(?:-eu|-ap)?\.cloudinary\.com$/.test(host)) return ['Cloudinary', 'Storage']
  if (/(^|\.)s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host)) return ['Amazon S3', 'Storage']
  if (host.endsWith('.pinecone.io')) return ['Pinecone', 'Vector database']
  return providers.get(host)
}

function hostname(raw) {
  if (!raw) return ''
  if (raw === 'other') return 'Other HTTP'
  const host = URL.parse(raw.includes('://') ? raw : 'https://' + raw)
    ?.hostname.toLowerCase()
    .replace(/\.$/, '')
  if (!host) return ''
  if (
    isIP(host.replace(/^\[|\]$/g, '')) ||
    !host.includes('.') ||
    /\.(local|internal|localhost|lan)$/.test(host)
  )
    return 'Internal HTTP'
  return /^[a-z0-9.-]{1,120}$/.test(host) ? host : 'Other HTTP'
}

const label = (value) => (/^[A-Za-z0-9_.-]{1,100}$/.test(value) ? value : '')
const operation = (value) => (/^[a-zA-Z_]{1,32}$/.test(value) ? value : '')

// Only project low-cardinality attributes. Never store raw client span names,
// statements, messaging destinations, exception text or full URLs.
export function dependency(s) {
  const client = s.kind === 3 || s.kind === 'SPAN_KIND_CLIENT'
  if (!client && ![4, 5, 'SPAN_KIND_PRODUCER', 'SPAN_KIND_CONSUMER'].includes(s.kind)) return
  const attrs = new Map((s.attributes || []).map(({ key, value }) => [key, value]))
  function str(...keys) {
    for (const key of keys) {
      const value = attrs.get(key)?.stringValue
      if (typeof value === 'string' && value) return value
    }
    return ''
  }
  const failed = s.status?.code === 2 || s.status?.code === 'STATUS_CODE_ERROR'
  const db = label(str('db.system.name', 'db.system')).toLowerCase()
  const queue = label(str('messaging.system')).toLowerCase()
  const rpc = label(str('rpc.system.name', 'rpc.system'))
  const peer = label(str('peer.service', 'service.peer.name'))
  if (db || queue || rpc) {
    const system = db || queue || rpc
    const type = db
      ? ['redis', 'memcached'].includes(db)
        ? 'cache'
        : 'database'
      : queue
        ? 'messaging'
        : 'rpc'
    const service = db
      ? databases.get(db) || db
      : queue
        ? { kafka: 'Kafka', rabbitmq: 'RabbitMQ', amqp: 'RabbitMQ' }[queue]
        : peer || label(str('rpc.service')) || rpc
    const target = typeof service === 'string' ? service : system
    const name =
      operation(
        str(
          'db.operation.name',
          'db.operation',
          'messaging.operation.type',
          'messaging.operation',
          'rpc.method',
        ),
      ) || (db ? 'query' : queue ? 'message' : 'call')
    return {
      service: target,
      type,
      name,
      error: failed,
      message: failed ? target + ' ' + name + ' failed' : '',
    }
  }
  const verb = operation(str('http.request.method', 'http.method')).toUpperCase()
  const address = str(
    'server.address',
    'net.peer.name',
    'http.host',
    'url.full',
    'http.url',
    'net.peer.ip',
  )
  if (!client || (!verb && !address && !peer)) return
  const host = hostname(address)
  const [service, category] = identify(host) || [peer || host || 'Other HTTP', 'External API']
  const method = /^(GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS)$/.test(verb) ? verb : 'HTTP'
  const action = str('faultlens.action')
  const name =
    service === 'Cloudinary' && /^(upload|destroy|rename|explicit|tags|resources|ping)$/.test(action)
      ? method + ' ' + action
      : method
  const code = attrs.get('http.response.status_code') || attrs.get('http.status_code')
  const status = Number(code?.intValue ?? code?.stringValue)
  const httpError = Number.isInteger(status) && status >= 400 && status <= 599
  const error = failed || httpError
  const message = httpError
    ? 'HTTP ' + status
    : /^HTTP [45]\d\d$/.test(s.status?.message)
      ? s.status.message
      : 'External request failed'
  return { service, category, type: 'api', name, error, message: error ? message : '' }
}

// When both ends are instrumented, the downstream server identifies the real
// service. Avoid adding its transport hostname as a second failing dependency.
export function linkedTrace(t) {
  if (!t.spans.some((s) => s.server && s.parent)) return t
  const clients = new Map(
    t.spans.filter((s) => s.parent && (s.type === 'api' || s.type === 'rpc')).map((s) => [s.id, s]),
  )
  if (!clients.size) return t
  const linked = new Map()
  for (const s of t.spans) {
    const client = clients.get(s.parent)
    if (s.server && client && (!client.error || s.error)) linked.set(client.id, client.parent)
  }
  if (!linked.size) return t
  return {
    ...t,
    spans: t.spans
      .filter((s) => !linked.has(s.id))
      .map((s) => {
        if (!linked.has(s.parent)) return s
        // Keep the caller's code location when collapsing the transport span.
        const caller = clients.get(s.parent).source
        const joined = { ...s, parent: linked.get(s.parent) }
        if (!s.source && caller) joined.source = { ...caller, kind: 'caller' }
        return joined
      }),
  }
}
