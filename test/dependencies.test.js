import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, get } from 'node:http'
import { once, EventEmitter } from 'node:events'
import { channel } from 'node:diagnostics_channel'
import { connectFaultLens } from '../public/faultlens-express.mjs'
import { decode, Monitor } from '../server/monitor.js'
import { Database } from '../server/storage.js'

test('long uploads finishing now still contribute to incident detection', () => {
  const store = new Monitor(0)
  const now = Date.now()
  for (let i = 0; i < 3; i++) {
    const base = { traceId: String(i), start: now - 90000 + i, error: true }
    store.add([
      { ...base, id: 'root', service: 'api', name: 'POST /videos', ms: 89995 },
      { ...base, id: 'child', parent: 'root', service: 'Cloudinary', name: 'POST upload', ms: 89990 },
    ])
  }
  store.tick(now + 100)
  assert.equal(store.incidents[0]?.service, 'Cloudinary')
})

async function listen(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port
}

async function fixture(t) {
  const batches = new EventEmitter()
  const endpoint = await listen(t, async (req, res) => {
    assert.equal(req.headers['x-faultlens-key'], 'test-key')
    let body = ''
    for await (const chunk of req) body += chunk
    assert.doesNotMatch(body, /private|test-key/i)
    res.end('{}')
    batches.emit('trace', decode(JSON.parse(body)))
  })
  const mongo = new EventEmitter()
  let middleware
  const stop = connectFaultLens(
    {
      use(fn) {
        middleware = fn
      },
    },
    {
      service: 'youplay-api',
      key: 'test-key',
      endpoint,
      mongo,
      apiHosts: ['127.0.0.1'],
    },
  )
  t.after(stop)
  return { mongo, middleware, batches }
}

test(
  'overlapping requests retain their own commands and failures, even out of order',
  { timeout: 8000 },
  async (t) => {
    const { middleware, mongo, batches } = await fixture(t)
    const pending = []
    for (const requestId of [1, 2]) {
      const res = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 200 })
      middleware({ method: 'GET', route: { path: '/' + requestId } }, res, () => {
        mongo.emit('commandStarted', { requestId, commandName: 'find', command: { filter: 'private' } })
        pending.push(res)
      })
    }
    for (const requestId of [2, 1]) {
      mongo.emit(requestId === 1 ? 'commandSucceeded' : 'commandFailed', {
        requestId,
        failure: 'private',
      })
      const waiting = once(batches, 'trace')
      pending[requestId - 1].emit('finish')
      const [[root, db]] = await waiting
      assert.equal(root.name, 'GET /' + requestId)
      assert.equal(db.parent, root.id)
      assert.equal(db.traceId, root.traceId)
      assert.equal(db.type, 'database')
      assert.equal(db.error, requestId === 2)
    }
  },
)

test(
  'real HTTP and fetch requests use only selected hosts, with one export per request',
  { timeout: 8000 },
  async (t) => {
    const target = await listen(t, (_, res) => {
      res.statusCode = 503
      res.end('private')
    })
    const { middleware, batches } = await fixture(t)
    const server = await listen(t, (req, res) =>
      middleware(req, res, async () => {
        req.route = { path: '/:id' }
        await (await fetch(target + '/private?token=private')).text()
        await new Promise((resolve) =>
          get(target + '/private', (r) => {
            r.resume()
            r.on('end', resolve)
          }),
        )
        res.end()
      }),
    )
    const waiting = once(batches, 'trace')
    await fetch(server + '/private')
    const [[root, ...calls]] = await waiting
    assert.equal(calls.length, 2)
    for (const c of calls) {
      assert.equal(c.parent, root.id)
      assert.equal(c.service, '127.0.0.1')
      assert.equal(c.message, 'HTTP 503')
    }
  },
)

test(
  'Cloudinary and MongoDB form two edges, detect handled failures, persist and recover',
  { timeout: 8000 },
  async (t) => {
    const { middleware, mongo, batches } = await fixture(t)
    const db = new Database(':memory:')
    t.after(() => db.close())
    let store = new Monitor(0, db)
    for (let i = 0; i < 6; i++) {
      const waiting = once(batches, 'trace')
      const res = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 200 })
      middleware({ method: 'POST', baseUrl: '/private', route: { path: '/avatar' } }, res, () => {
        mongo.emit('commandStarted', { requestId: i, commandName: 'update', command: 'private' })
        mongo.emit('commandSucceeded', { requestId: i, reply: { value: 'private' } })
        for (const host of ['api.cloudinary.com.private', 'api.cloudinary.com']) {
          const request = {
            origin: 'https://' + host,
            method: 'POST',
            path: '/v1_1/private/image/upload?private',
          }
          channel('undici:request:create').publish({ request })
          channel('undici:request:headers').publish({
            request,
            response: { statusCode: i < 3 ? 400 : 200 },
          })
        }
        res.emit('finish')
      })
      const [spans] = await waiting
      assert.equal(spans.length, 3)
      store.add(spans)
      store.tick(Date.now() + 100)
      if (i === 2) {
        store = new Monitor(0, db)
        const view = store.snapshot(15, Date.now() + 100)
        assert.equal(view.count, 3)
        assert.equal(view.metrics[1], 0)
        assert.equal(view.services.find((s) => s.name === 'Cloudinary').errors, 3)
        assert.deepEqual(view.links, [
          ['youplay-api', 'MongoDB'],
          ['youplay-api', 'Cloudinary'],
        ])
        assert.deepEqual(view.incidents[0].path, ['youplay-api', 'Cloudinary'])
        assert.equal(view.incidents[0].detection.operation, 'POST upload')
      }
    }
    assert.ok(store.incidents[0].end)
  },
)

test('standard OTLP client spans normalize a shared resource and omit raw statements and URLs', () => {
  const span = (id, attrs) => ({
    kind: 3,
    traceId: 'a'.repeat(32),
    spanId: id.repeat(16),
    parentSpanId: 'b'.repeat(16),
    startTimeUnixNano: '1000000',
    endTimeUnixNano: '3000000',
    name: 'private',
    attributes: Object.entries(attrs).map(([key, stringValue]) => ({ key, value: { stringValue } })),
  })
  const spans = decode({
    resourceSpans: [
      {
        scopeSpans: [
          {
            spans: [
              span('c', {
                'db.system': 'mongodb',
                'db.operation': 'aggregate',
                'db.statement': 'private',
              }),
              span('d', {
                'http.request.method': 'GET',
                'server.address': 'api-eu.cloudinary.com',
                'url.full': 'private',
              }),
            ],
          },
        ],
      },
    ],
  })
  assert.deepEqual(
    spans.map((s) => [s.service, s.name]),
    [
      ['MongoDB', 'aggregate'],
      ['Cloudinary', 'GET'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(spans), /private/)
})
