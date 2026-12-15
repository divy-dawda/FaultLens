import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { request } from 'node:https'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'

// Run production services in a unique project. Only Caddy is reachable from the host.
const project = 'faultlens-check-' + randomBytes(8).toString('hex')
const code = randomBytes(32).toString('hex')
const railway = process.argv.includes('--railway')
const overlay =
  `services:
  caddy:
    ports: !override ["127.0.0.1::443"]
` +
  (railway
    ? `  faultlens:
    init: false
    user: "0"
    environment:
      FAULTLENS_ORIGIN: ""
      RAILWAY_PUBLIC_DOMAIN: localhost
      RAILWAY_SERVICE_ID: local-test
      RAILWAY_VOLUME_MOUNT_PATH: /app/data
`
    : '')
function compose(...args) {
  return execFileSync(
    'docker',
    ['compose', '-p', project, '-f', 'compose.production.yaml', '-f', '-', ...args],
    {
      env: {
        ...process.env,
        FAULTLENS_DOMAIN: 'localhost',
        FAULTLENS_SIGNUP_CODE: code,
        FAULTLENS_REGISTRATION: railway ? 'open' : 'invite',
        BREVO_API_KEY: '',
        FAULTLENS_EMAIL_FROM: '',
      },
      input: overlay,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  ).trim()
}

let port, ca
const headers = { host: 'localhost', origin: 'https://localhost' }
function api(path, body, extra = {}, status = 200) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        servername: 'localhost',
        ca,
        path,
        method: body ? 'POST' : 'GET',
        headers: { ...headers, ...extra, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (part) => (data += part))
        res.on('error', reject)
        res.on('end', () => {
          try {
            assert.equal(res.statusCode, status, path + ' returned HTTP ' + res.statusCode)
            resolve({ body: JSON.parse(data), cookie: res.headers['set-cookie']?.[0] })
          } catch (err) {
            reject(err)
          }
        })
      },
    )
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}
async function live(user, source, cookie) {
  const socket = new WebSocket('wss://127.0.0.1:' + port + '/live?user=' + user + '&source=' + source, {
    ca,
    servername: 'localhost',
    headers: { ...headers, cookie },
    handshakeTimeout: 6000,
  })
  try {
    const [data] = await once(socket, 'message', { signal: AbortSignal.timeout(10000) })
    return JSON.parse(data)
  } finally {
    socket.close()
  }
}

const config = JSON.parse(compose('config', '--format', 'json'))
assert.equal(config.services.faultlens.ports?.length || 0, 0)
assert.equal(config.services.caddy.ports.length, 1)
assert.equal(config.services.caddy.ports[0].host_ip, '127.0.0.1')
try {
  compose('up', '--build', '--detach', '--wait', '--wait-timeout', '150')
  port = Number(compose('port', 'caddy', '443').split(':').at(-1))
  // The public root certificate stays in this process. No host trust settings change.
  for (let i = 0; i < 25; i++) {
    try {
      ca = compose('exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt')
      if ((await api('/api/health')).body.ready) break
    } catch (error) {
      if (i === 24) throw error
    }
    await delay(500)
  }
  assert.equal((await api('/api/workspace')).body.registrationCodeRequired, !railway)
  if (railway) {
    assert.match(compose('exec', '-T', 'faultlens', 'cat', '/proc/1/status'), /^Uid:\s+1000\s+1000/m)
    console.log('Verified Railway startup drops privileges to the node user')
  }
  const account = { email: 'verify@example.invalid', password: randomBytes(24).toString('hex') }
  if (!railway) await api('/api/signup', account, {}, 403)
  const signup = await api('/api/signup', railway ? account : { ...account, code })
  assert.ok(signup.cookie?.includes('; Secure'))
  const cookie = signup.cookie.split(';')[0]
  const { body: app } = await api('/api/projects', { name: 'Docker check' }, { cookie }, 201)
  const traceId = randomBytes(16).toString('hex')
  const span = {
    traceId,
    spanId: randomBytes(8).toString('hex'),
    name: 'Checkout',
    startTimeUnixNano: String(Date.now() - 30) + '000000',
    endTimeUnixNano: String(Date.now()) + '000000',
  }
  await api(
    '/v1/traces',
    {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'Cart' } }] },
          scopeSpans: [{ spans: [span] }],
        },
      ],
    },
    { 'x-faultlens-key': app.token },
  )
  const checkTrace = async () => {
    const { body } = await api('/api/workspace', undefined, { cookie })
    assert.equal(body.projects.find((item) => item.id === app.id)?.count, 1)
    const snapshot = await live(body.user.id, app.id, cookie)
    assert.equal(snapshot.services[0].name, 'Cart')
    assert.ok(snapshot.traces.some((t) => t.id === traceId))
  }
  await checkTrace()
  console.log('Verified local HTTPS, registration, secure session, OTLP and live WebSocket')
  assert.match(compose('exec', '-T', 'faultlens', 'npm', 'run', 'backup'), /Verified backup/)
  const original = compose('ps', '-q', 'faultlens')
  compose(
    'up',
    '--no-deps',
    '--force-recreate',
    '--detach',
    '--wait',
    '--wait-timeout',
    '90',
    'faultlens',
  )
  assert.notEqual(compose('ps', '-q', 'faultlens'), original)
  await checkTrace()
  console.log('Verified backup and persisted session, project and trace after replacing the container')
} finally {
  compose('down', '--volumes', '--rmi', 'local')
}
