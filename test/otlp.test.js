import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { traceLimit, tracePayload } from '../server/otlp.js'
import { decode } from '../server/monitor.js'

// Serialized with Python's official ExportTraceServiceRequest. A server span
// has a MongoDB child and a failed Cloudinary client with an integer HTTP code.
const fixture = Buffer.from(
  'CqADChkKFwoMc2VydmljZS5uYW1lEgcKBXN0b2NrEoIDEjwKEAABAgMEBQYHCAkKCwwNDg8SCAEBAQEBAQEBKgpHRVQgL3N0b2NrMAI5AAAqNv6clxdBQHinN/6clxcSfQoQAAECAwQFBgcICQoLDA0ODxIIAgICAgICAgIiCAEBAQEBAQEBKgdwcml2YXRlMAM5AAAqNv6clxdBQHinN/6clxdKGwoOZGIuc3lzdGVtLm5hbWUSCQoHbW9uZ29kYkobChFkYi5vcGVyYXRpb24ubmFtZRIGCgRmaW5kEsIBChAAAQIDBAUGBwgJCgsMDQ4PEggDAwMDAwMDAyIIAQEBAQEBAQEqB3ByaXZhdGUwAzkAACo2/pyXF0FAeKc3/pyXF0odChNodHRwLnJlcXVlc3QubWV0aG9kEgYKBFBPU1RKJgoOc2VydmVyLmFkZHJlc3MSFAoSYXBpLmNsb3VkaW5hcnkuY29tSiAKGWh0dHAucmVzcG9uc2Uuc3RhdHVzX2NvZGUSAxj2A1oJEgdwcml2YXRlegkSB3ByaXZhdGU=',
  'base64',
)

test('OTLP protobuf preserves IDs, timings and dependency classifications', async () => {
  const spans = decode(await tracePayload(fixture, true))
  assert.deepEqual(decode(await tracePayload(gzipSync(fixture), true, 'gzip')), spans)
  const [server, db, api] = spans
  assert.equal(server.service, 'stock')
  assert.equal(server.server, true)
  assert.equal(server.traceId, '000102030405060708090a0b0c0d0e0f')
  assert.equal(server.start, 1700000000000)
  assert.equal(server.ms, 25)
  assert.equal(server.parent, '')
  assert.equal(db.parent, server.id)
  assert.equal(db.service, 'MongoDB')
  assert.equal(db.name, 'find')
  assert.equal(api.service, 'Cloudinary')
  assert.equal(api.error, true)
  assert.equal(api.message, 'HTTP 502')
  assert.doesNotMatch(JSON.stringify(spans), /private/)
})

test('reject malformed OTLP, unsupported encodings and oversized gzip output', async () => {
  await assert.rejects(tracePayload(fixture.subarray(0, -1), true))
  const invalid = Buffer.from(fixture)
  const offset = invalid.indexOf(Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'))
  invalid.fill(0, offset, offset + 16)
  await assert.rejects(tracePayload(invalid, true), /Invalid identifier/)
  await assert.rejects(tracePayload(fixture, true, 'gzip'))
  await assert.rejects(tracePayload(fixture, true, 'br'), { status: 415 })
  await assert.rejects(tracePayload(gzipSync(Buffer.alloc(traceLimit + 1)), true, 'gzip'), {
    status: 413,
  })
  assert.deepEqual(await tracePayload(gzipSync('{"resourceSpans":[]}'), false, 'gzip'), {
    resourceSpans: [],
  })
})
