import test from 'node:test'
import assert from 'node:assert/strict'
import { decode, Monitor } from '../server/monitor.js'
import { buildInfo, codeLocation } from '../server/code.js'
import { addedLine, locate, preview } from '../src/github.js'
import { tracePayload } from '../server/otlp.js'
import { linkedTrace } from '../server/dependencies.js'
import protobuf from 'protobufjs'

const sha = '1234567890'.repeat(4)
const attr = (key, stringValue) => ({ key, value: { stringValue } })
const repos = [{ service: 'shop', repo: 'example/shop' }]
const path = 'src/checkout.ts'
test('a collapsed HTTP span contributes a labeled caller frame without overriding a downstream exception', () => {
  const caller = { service: 'shop', sha, path, line: 12, kind: 'call' }
  const down = { id: 'c', service: 'orders', parent: 'b', server: true, error: true }
  const raw = {
    spans: [{ id: 'a', service: 'shop' }, { id: 'b', parent: 'a', type: 'api', source: caller }, down],
  }
  const item = { trace: linkedTrace(raw), detection: { spanId: 'c' }, service: 'orders' }
  assert.equal(locate(item, repos).kind, 'Caller frame')
  assert.equal(locate(item, repos).service, 'shop')
  down.source = { service: 'orders', kind: 'exception', path: 'server.py', line: 47 }
  item.trace = linkedTrace(raw)
  assert.equal(locate(item, repos).kind, 'Exception frame')
  assert.equal(locate(item, repos).url, undefined)
})
const stack = (stacktrace) => ({
  events: [{ name: 'exception', attributes: [attr('exception.stacktrace', stacktrace)] }],
})

test('JSON dependency retains application frame and commit on the exact detected span', () => {
  const now = Date.now()
  const spans = []
  for (let i = 1; i <= 3; i++) {
    const props = {
      traceId: String(i).repeat(32),
      startTimeUnixNano: String(now - 1000 + i * 100) + '000000',
      endTimeUnixNano: String(now - 950 + i * 100) + '000000',
    }
    spans.push({ ...props, spanId: 'a'.repeat(16), kind: 2, name: 'GET /checkout' })
    spans.push({
      ...props,
      spanId: 'b'.repeat(16),
      parentSpanId: 'a'.repeat(16),
      kind: 3,
      status: { code: 2 },
      attributes: [
        attr('server.address', 'api.cloudinary.com'),
        attr('http.method', 'POST'),
        attr('code.file.path', path),
        attr('code.function.name', 'upload'),
        { key: 'code.line.number', value: { intValue: '42' } },
      ],
    })
  }
  const store = new Monitor(0)
  store.add(
    decode({
      resourceSpans: [
        {
          resource: { attributes: [attr('service.name', 'shop'), attr('vcs.ref.head.revision', sha)] },
          scopeSpans: [{ spans }],
        },
      ],
    }),
  )
  store.tick()
  const [item] = store.incidents
  assert.equal(item.service, 'Cloudinary')
  const result = locate(item, repos)
  assert.equal(result.url, 'https://github.com/example/shop/blob/' + sha + '/' + path + '#L42')
  assert.equal(result.fn, 'upload')
  assert.equal(result.kind, 'Call site')
  assert.equal(locate(item, []).url, undefined)
  const [parent, child] = item.trace.spans
  parent.source = { ...child.source, sha: undefined }
  delete child.source
  assert.equal(locate(item, repos).kind, 'Caller frame')
  assert.equal(locate(item, repos).url, undefined)
  delete item.detection.spanId
  assert.equal(locate(item, repos), undefined)
})

test('OTLP protobuf exception keeps the innermost application frame without raw stack text', async () => {
  const schema = protobuf.loadSync('server/otlp.proto').lookupType('ExportTraceServiceRequest')
  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            attr('faultlens.source.root', '/srv/private'),
            attr('vcs.ref.head.revision', sha),
          ],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: Buffer.alloc(16, 1),
                spanId: Buffer.alloc(8, 2),
                startTimeUnixNano: 1234567,
                endTimeUnixNano: 2345678,
                ...stack(
                  'Traceback\n  File "/srv/private/main.py", line 1, in run\n  File "/srv/private/cart.py", line 37, in save\nError: secret',
                ),
              },
            ],
          },
        ],
      },
    ],
  }
  const spans = decode(await tracePayload(schema.encode(payload).finish(), true))
  assert.equal(spans[0].source.path, 'cart.py')
  assert.equal(spans[0].source.line, 37)
  assert.equal(spans[0].source.fn, 'save')
  assert.equal(spans[0].source.kind, 'exception')
  assert.doesNotMatch(JSON.stringify(spans), /secret|private|main.py/)
})

test('source normalization rejects secrets, path escapes, local prefixes and mutable revisions', () => {
  const build = buildInfo([attr('faultlens.source.root', 'C:\\app'), attr('service.version', 'main')])
  const source = codeLocation(
    stack(
      'Error: private\n at helper (C:\\app\\node_modules\\x.js:4:5)\n at charge (C:\\app\\src\\pay.js:23:4)',
    ),
    'shop',
    build,
  )
  assert.equal(source.path, 'src/pay.js')
  assert.equal(source.sha, undefined)
  for (const bad of [
    '.env',
    '../x.js',
    '/home/user/x.js',
    'x?secret.js',
    'https://evil.invalid/x.js',
    'C:/app2/x.js',
    'src/%2e%2e/x.js',
    'src/.hidden/x.js',
    'src/node_modules/test.js',
  ]) {
    assert.equal(
      codeLocation(
        { attributes: [attr('code.file.path', bad), attr('code.line.number', '1')] },
        'shop',
        build,
      ),
      undefined,
    )
  }
})

test('public file context is pinned, credential-free and checks exact new lines across hunks', async (t) => {
  const patch =
    '@@ -8,3 +8,3 @@\n context\n-old\n+replacement\n context\n@@ -30,1 +30,2 @@\n context\n+added'
  assert.equal(addedLine(patch, 8), false)
  assert.equal(addedLine(patch, 9), true)
  assert.equal(addedLine(patch, 10), false)
  assert.equal(addedLine(patch, 31), true)
  assert.equal(addedLine(undefined, 31), false)
  const frame = { repo: 'example/shop', path, sha, line: 9, url: 'https://github.com/example/shop' }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.ok(url.startsWith('https://api.github.com/repos/example/shop/'))
    calls.push(url)
    if (url.includes('/contents/')) return new Response('source\n'.repeat(11))
    if (url.includes('/commits?'))
      return Response.json([{ sha, commit: { message: 'Fix upload\nExtra' } }])
    return Response.json({ files: [{ filename: path, patch }] })
  })
  const result = await preview(frame)
  assert.ok(calls[0].endsWith('?ref=' + sha))
  assert.equal(new URL(calls[1]).searchParams.get('sha'), sha)
  assert.equal(result.changed, true)
  assert.equal(result.commits[0].title, 'Fix upload')
  assert.deepEqual(
    result.lines.map((l) => l.number),
    [6, 7, 8, 9, 10, 11],
  )
  await assert.rejects(preview({ ...frame, line: 12 }), /unavailable/)
  await assert.rejects(preview({ ...frame, sha: undefined }), /deployed revision/)
})
