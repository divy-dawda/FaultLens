// End-to-end check with the official OpenTelemetry agents and exporters.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { WebSocket } from 'ws'

const children = []
function start(program, args, env) {
  const child = spawn(program, args, {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, ...env },
  })
  children.push(child)
  return child
}
async function ready(child) {
  const lines = createInterface({ input: child.stdout })
  const [line] = await Promise.race([
    once(lines, 'line', { signal: AbortSignal.timeout(45000) }),
    once(child, 'exit').then(() => {
      throw Error('Service exited before startup')
    }),
  ])
  return line
}

let socket
try {
  const free = createServer().listen(0, '127.0.0.1')
  await once(free, 'listening')
  const port = String(free.address().port)
  await new Promise((resolve) => free.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  await ready(
    start(process.execPath, ['server/main.js'], {
      PORT: port,
      HOST: '127.0.0.1',
      FAULTLENS_DB: ':memory:',
      FAULTLENS_REGISTRATION: 'open',
      BREVO_API_KEY: '',
      FAULTLENS_EMAIL_FROM: '',
    }),
  )
  const post = (path, body, cookie = '') =>
    fetch(origin + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    })
  const signup = await post('/api/signup', {
    email: 'local@example.invalid',
    password: randomBytes(20).toString('hex'),
  })
  assert.equal(signup.status, 200)
  const cookie = signup.headers.get('set-cookie').split(';')[0]
  const { user } = await signup.json()
  const { id, token } = await (await post('/api/projects', { name: 'Languages' }, cookie)).json()
  assert.ok(token)
  const env = {
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: origin + '/v1/traces',
    OTEL_EXPORTER_OTLP_TRACES_HEADERS: 'x-faultlens-key=' + token,
    OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: 'http/protobuf',
    OTEL_TRACES_EXPORTER: 'otlp',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_LOGS_EXPORTER: 'none',
    OTEL_BSP_SCHEDULE_DELAY: '100',
  }
  const stock = await ready(
    start(
      'java',
      ['-javaagent:data/polyglot/opentelemetry-javaagent.jar', 'scripts/languages/Stock.java'],
      {
        ...env,
        OTEL_JAVAAGENT_ENABLED: 'true',
        OTEL_SERVICE_NAME: 'java-stock',
        OTEL_EXPORTER_OTLP_TRACES_COMPRESSION: 'gzip',
      },
    ),
  )
  assert.match(stock, /^\d+$/)
  const shop = start('python', ['scripts/languages/shop.py', stock], {
    ...env,
    OTEL_SERVICE_NAME: 'python-shop',
  })
  assert.equal((await once(shop, 'exit', { signal: AbortSignal.timeout(30000) }))[0], 0)
  socket = new WebSocket(origin.replace('http:', 'ws:') + '/live?source=' + id + '&user=' + user.id, {
    headers: { cookie, origin },
  })
  const signal = AbortSignal.timeout(12000)
  let frame
  do {
    frame = JSON.parse((await once(socket, 'message', { signal }))[0])
    console.log(
      'Observed services',
      frame.services.map((s) => s.name),
    )
  } while (!frame.links.some(([a, b]) => a === 'python-shop' && b === 'java-stock'))
  assert.equal(frame.count, 1)
  const trace = frame.traces[0]
  assert.equal(trace.root.service, 'python-shop')
  assert.ok(trace.spans.some((s) => s.service === 'java-stock' && s.error && s.parent === trace.root.id))
  console.log('Verified one distributed trace with a failed Java dependency.')
  if (process.argv.includes('--go')) {
    const go = start('go', ['-C', 'data/polyglot/go', 'run', '.'], {
      ...env,
      OTEL_SERVICE_NAME: 'go-example',
    })
    assert.equal((await once(go, 'exit', { signal: AbortSignal.timeout(180000) }))[0], 0)
    const deadline = AbortSignal.timeout(10000)
    do {
      frame = JSON.parse((await once(socket, 'message', { signal: deadline }))[0])
    } while (!frame.traces.some((t) => t.root.service === 'go-example' && t.root.name === 'hello'))
    console.log('Verified the Go guide example.')
  }
} finally {
  socket?.terminate()
  for (const child of children) child.kill()
}
