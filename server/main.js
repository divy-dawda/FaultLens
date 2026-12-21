import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { Accounts, ApiError } from './accounts.js'
import { Alerts } from './alerts.js'
import { brevoMailer, EmailCodes } from './email.js'
import { readFile } from 'node:fs/promises'
import { chownSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { Monitor, decode } from './monitor.js'
import { protobufReply, traceLimit, tracePayload } from './otlp.js'
import { startDemo, scenarios } from './demo.js'
import { Database } from './storage.js'

const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '127.0.0.1'
const railway = Boolean(process.env.RAILWAY_SERVICE_ID)
const configuredOrigin =
  process.env.FAULTLENS_ORIGIN ||
  (railway && process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '')
const origin = new URL(configuredOrigin || 'http://127.0.0.1:' + port).origin
const production = railway || process.env.FAULTLENS_PRODUCTION === 'true'
const registration =
  process.env.FAULTLENS_REGISTRATION ??
  (production || process.env.FAULTLENS_SIGNUP_CODE ? 'invite' : 'open')
if (!['open', 'invite'].includes(registration))
  throw Error('FAULTLENS_REGISTRATION must be open or invite')
const signupCode = registration === 'invite' ? process.env.FAULTLENS_SIGNUP_CODE : undefined
if (registration === 'invite' && !/^[0-9a-f]{64}$/i.test(signupCode || ''))
  throw Error('FAULTLENS_SIGNUP_CODE must contain 64 hexadecimal characters')
if (
  production &&
  (!origin.startsWith('https://') || origin !== configuredOrigin || process.argv.includes('--dev'))
)
  throw Error('Production requires an exact HTTPS origin and a production build')
if (railway) {
  if (
    process.env.RAILWAY_VOLUME_MOUNT_PATH !== '/app/data' ||
    (process.env.FAULTLENS_DB && process.env.FAULTLENS_DB !== '/app/data/faultlens.sqlite')
  )
    throw Error('Mount the Railway volume at /app/data before starting FaultLens')
  // Railway mounts a new volume as root. Drop privileges before opening SQLite or any port.
  if (process.getuid?.() === 0) {
    chownSync('/app/data', 1000, 1000)
    process.setgroups([])
    process.setgid('node')
    process.setuid('node')
  }
}
const db = new Database()
const origins = new Set([origin, 'http://127.0.0.1:' + port, 'http://localhost:' + port])
const publicSignup = production && registration === 'open'
const mailer = brevoMailer(process.env, origin)
if (!mailer && db.db.prepare("SELECT 1 FROM settings WHERE name='emailRequired'").get())
  throw Error('Restore BREVO_API_KEY and FAULTLENS_EMAIL_FROM to enable verified registration')
if (mailer) db.db.exec("INSERT OR IGNORE INTO settings VALUES('emailRequired','true')")
const codes = mailer ? new EmailCodes(db.db, mailer) : null
const accounts = new Accounts(db, origin, { signupCode, publicSignup, railway, codes })
const alerts = new Alerts(db, origin, mailer)
const access = { registrationCodeRequired: Boolean(signupCode), emailVerification: Boolean(codes) }
const spanCounts = new Map()
let spanWindowEnd = 0
let totalSpans = 0
function checkTraffic(project, count) {
  const now = Date.now()
  if (now >= spanWindowEnd) {
    spanCounts.clear()
    totalSpans = 0
    spanWindowEnd = now + 60000
  }
  const next = (spanCounts.get(project) || 0) + count
  if (next > 1000 || totalSpans + count > 3000)
    throw new ApiError(429, 'Trace limit reached. Reduce your sample rate or batch size.')
  spanCounts.set(project, next)
  totalSpans += count
}
const internal = randomBytes(32).toString('hex')
const stores = new Map()
function store(id) {
  if (!stores.has(id)) stores.set(id, new Monitor(id === 'demo' ? 350 : 5000, db, id))
  return stores.get(id)
}
for (const p of db.db.prepare('SELECT id FROM projects').all()) store(p.id)

function workspace(user) {
  const now = Date.now()
  return {
    user,
    ...access,
    updated: now,
    projects: accounts.projects(user).map((p) => {
      const m = store(p.id)
      let last = 0,
        appLast = 0,
        count = 0,
        errors = 0
      for (const t of m.traces.values()) {
        last = Math.max(last, t.root.start)
        if (t.root.name !== 'FaultLens connection test' || t.root.service !== 'sample-gateway')
          appLast = Math.max(appLast, t.root.start)
        if (now - t.root.start < 900000) {
          count++
          if (t.root.error) errors++
        }
      }
      return {
        ...p,
        last,
        appLast,
        count,
        errors,
        active: m.incidents.filter((i) => !i.end).length,
      }
    }),
  }
}
const vite = process.argv.includes('--dev')
  ? await (
      await import('vite')
    ).createServer({
      server: {
        middlewareMode: true,
        hmr: false,
        fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/*.sqlite*'] },
      },
      appType: 'mpa',
    })
  : null
let demo

async function body(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new ApiError(413, 'Payload too large')
  let bytes = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > limit) throw new ApiError(413, 'Payload too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
function allowed(req) {
  return (
    (!req.headers.origin || origins.has(req.headers.origin)) &&
    [...origins].some((o) => new URL(o).host === req.headers.host)
  )
}
const app = http.createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  const media = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  const binary = req.method === 'POST' && path === '/v1/traces' && media === 'application/x-protobuf'
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  function reply(status, data) {
    if (binary) {
      res.writeHead(status, { 'Content-Type': 'application/x-protobuf' })
      return res.end(protobufReply(status, data.error))
    }
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  try {
    const probe =
      railway &&
      req.method === 'GET' &&
      path === '/api/health' &&
      req.headers.host === 'healthcheck.railway.app'
    if (!probe && !allowed(req)) return reply(403, { error: 'Unrecognized host or origin' })
    const preferences = path.match(/^\/api\/projects\/([\w-]+)\/alerts$/)
    if (preferences && req.method === 'GET')
      return reply(200, alerts.handle(accounts.require(req), preferences[1]))
    if (path === '/api/workspace' && req.method === 'GET') {
      const user = accounts.session(accounts.sessionId(req))
      return reply(200, user ? workspace(user) : { user: null, projects: [], ...access })
    }
    if (req.method === 'POST') {
      if (!binary && media !== 'application/json')
        return reply(415, {
          error:
            path === '/v1/traces' ? 'Expected OTLP/HTTP protobuf or JSON' : 'Expected application/json',
        })
      if (path === '/v1/traces' || path === '/demo/traces') {
        if (path === '/demo/traces' && req.headers['x-demo-token'] !== internal)
          return reply(403, { error: 'Demo only' })
        const project = path === '/demo/traces' ? 'demo' : accounts.destination(req)
        const payload = await tracePayload(
          await body(req, traceLimit),
          binary,
          req.headers['content-encoding']?.toLowerCase(),
        )
        // An upload can outlive the key or account that authorized it.
        if (project !== 'demo') accounts.destination(req)
        const spans = decode(payload)
        if (publicSignup && project !== 'demo') checkTraffic(project, spans.length)
        store(project).add(spans)
        return reply(200, {})
      }
      const input = JSON.parse((await body(req, 8192)).toString())
      if (path === '/api/email-code') {
        accounts.requestCode(req, input)
        return reply(202, {})
      }
      if (path === '/api/reset-password') {
        await accounts.resetPassword(req, input)
        return reply(200, {})
      }
      if (path === '/api/signup' || path === '/api/login') {
        const user = await accounts.authenticate(req, res, input, path === '/api/signup')
        if (!user) return reply(202, { verificationRequired: true })
        return reply(200, workspace(user))
      }
      if (path === '/api/logout') {
        accounts.logout(req, res)
        return reply(200, {})
      }
      if (path === '/api/account/delete') {
        const { owner, projects } = await accounts.deleteAccount(req, res, input)
        for (const id of projects) {
          stores.delete(id)
          spanCounts.delete(id)
        }
        for (const client of ws.clients) {
          if (client.owner === owner) client.close(4001, 'Account deleted')
        }
        return reply(200, { deleted: true })
      }
      const user = accounts.require(req)
      if (preferences) return reply(200, alerts.handle(user, preferences[1], input))
      const repository = path.match(/^\/api\/projects\/([\w-]+)\/repository$/)
      if (repository) return reply(200, accounts.repository(user, repository[1], input))
      if (path === '/api/projects') return reply(201, accounts.create(user, input.name))
      const keys = path.match(/^\/api\/projects\/([\w-]+)\/keys(?:\/([\w-]+)\/revoke)?$/)
      if (keys) {
        if (!keys[2]) return reply(201, accounts.issue(user, keys[1]))
        accounts.revoke(user, keys[1], keys[2])
        return reply(200, {})
      }
      if (path === '/api/fault' && demo) {
        const { fault } = input
        if (typeof fault !== 'string' || (fault !== 'none' && !Object.hasOwn(scenarios, fault)))
          return reply(400, { error: 'Unknown scenario' })
        db.fault = fault
        demo.fault = fault
        return reply(200, { fault })
      }
      return reply(404, {})
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, {})
    if (path === '/api/health') {
      db.db.prepare('SELECT id FROM projects LIMIT 1').get()
      return reply(demo ? 200 : 503, { ready: !!demo })
    }
    const page = path.replace(/\/$/, '')
    // Preserve direct installs pinned to the first published release.
    if (page === '/faultlens-node-0.1.0.tgz') {
      res.writeHead(302, {
        Location: 'https://registry.npmjs.org/faultlens-node/-/faultlens-node-0.1.0.tgz',
      })
      return res.end()
    }
    const docs = /^\/docs(?:\/[a-z0-9-]+)?$/.test(page)
    if (path === '/index.html' || path === '/app.html') {
      res.writeHead(308, {
        Location: (path === '/app.html' ? '/app' : '/') + req.url.slice(path.length),
      })
      return res.end()
    }
    if (vite) {
      if (page === '/app' || docs)
        req.url = (docs ? '/index.html' : '/app.html') + req.url.slice(path.length)
      return vite.middlewares(req, res)
    }
    if (path === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end(
        'User-agent: *\nDisallow: /api/\nDisallow: /live\nDisallow: /v1/\nSitemap: ' +
          origin +
          '/sitemap.xml\n',
      )
    }
    if (path === '/sitemap.xml') {
      const routes = JSON.parse(await readFile('dist/routes.json', 'utf8'))
      const urls = routes.map((route) => '<url><loc>' + origin + route + '</loc></url>').join('\n')
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' })
      return res.end(
        '<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          urls +
          '</urlset>',
      )
    }
    const file =
      page === '/app' ? '/app.html' : docs ? page + '/index.html' : page === '' ? '/index.html' : path
    if (
      !docs &&
      !/^\/(assets\/[\w.-]+|app\.html|index\.html|logo\.svg|faultlens-(?:express|node)\.mjs|faultlens-node-\d+\.\d+\.\d+\.tgz)$/.test(
        file,
      )
    )
      return reply(404, {})
    const types = {
      html: 'text/html',
      js: 'text/javascript',
      mjs: 'text/javascript',
      tgz: 'application/gzip',
      css: 'text/css',
      woff2: 'font/woff2',
      svg: 'image/svg+xml',
    }
    const content = await readFile('dist' + file)
    if (file.startsWith('/assets/'))
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    if (file.endsWith('.html')) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; connect-src 'self' https://api.github.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
      if (file !== '/app.html') res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
    }
    res.writeHead(200, {
      'Content-Type': types[file.split('.').pop()] || 'application/octet-stream',
    })
    res.end(content)
  } catch (err) {
    if (err.status === 429) res.setHeader('Retry-After', '60')
    if (err instanceof ApiError) return reply(err.status, { error: err.message })
    if (err.code === 'ERR_SQLITE_ERROR') {
      console.error('Telemetry write failed', err.message)
      return reply(503, { error: 'Storage unavailable' })
    }
    reply(err.code === 'ENOENT' ? 404 : 400, { error: 'Invalid request' })
  }
})
const ws = new WebSocketServer({
  server: app,
  path: '/live',
  maxPayload: 1024,
  perMessageDeflate: true,
  verifyClient: ({ req }) => {
    if (!allowed(req)) return false
    const params = new URL(req.url, 'http://localhost').searchParams
    const user = accounts.session(accounts.sessionId(req))
    return (
      !!user && user.id === params.get('user') && accounts.owns(user, params.get('source') || 'demo')
    )
  },
})
function snapshot(client) {
  return JSON.stringify({
    ...store(client.store).snapshot(client.minutes),
    fault: client.store === 'demo' ? demo?.fault || 'none' : 'none',
  })
}
ws.on('connection', (client, req) => {
  const params = new URL(req.url, 'http://localhost').searchParams
  client.owner = params.get('user')
  client.store = params.get('source') || 'demo'
  client.session = accounts.sessionId(req)
  client.minutes = [1, 5, 15].find((m) => m === Number(params.get('minutes'))) || 15
  client.on('error', () => client.terminate())
  client.send(snapshot(client))
})
await new Promise((resolve) => app.listen(port, host, resolve))
const firstRun = db.fault === undefined
demo = await startDemo(
  store('demo'),
  'http://127.0.0.1:' + port + '/demo/traces',
  firstRun,
  db.fault,
  internal,
  railway ? () => Array.from(ws.clients).some((client) => client.store === 'demo') : undefined,
)
if (firstRun) db.fault = demo.fault
console.log('FaultLens ready at http://127.0.0.1:' + port)
const timer = setInterval(() => {
  for (const m of stores.values()) m.tick()
  alerts.drain().catch(() => console.error('Notification queue unavailable'))
  const cache = Object.create(null)
  for (const client of ws.clients) {
    if (!accounts.session(client.session)) {
      client.close(4001, 'Session ended')
      continue
    }
    if (client.readyState !== 1 || client.bufferedAmount > 0) continue
    const key = client.store + ':' + client.minutes
    client.send((cache[key] ??= snapshot(client)))
  }
}, 1000)

async function shutdown() {
  clearInterval(timer)
  for (const client of ws.clients) client.terminate()
  await demo.close()
  await vite?.close()
  app.close(() => db.close())
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
