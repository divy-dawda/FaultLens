import protobuf from 'protobufjs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { ApiError } from './accounts.js'

const schema = protobuf.loadSync(fileURLToPath(new URL('./otlp.proto', import.meta.url)))
const request = schema.lookupType('ExportTraceServiceRequest')
const failure = schema.lookupType('ErrorStatus')
const rpcCodes = { 400: 3, 401: 16, 403: 7, 413: 8, 415: 3, 429: 8, 503: 14 }
const unzip = promisify(gunzip)
export const traceLimit = 4 * 1024 * 1024

export function protobufReply(status, message) {
  // A successful ExportTraceServiceResponse has no fields.
  if (status === 200) return Buffer.alloc(0)
  return failure.encode({ code: rpcCodes[status] ?? 2, message }).finish()
}

function hex(bytes, length) {
  if (bytes.length !== length || !bytes.some(Boolean)) throw Error('Invalid identifier')
  return Buffer.from(bytes).toString('hex')
}

function fromProtobuf(buffer) {
  const reader = protobuf.Reader.create(buffer)
  // Bound allocations even for batches of tiny, empty nested messages.
  let remaining = 250000
  const tag = reader.tag
  reader.tag = function () {
    if (--remaining < 0) throw new ApiError(413, 'Split the trace batch')
    return tag.call(this)
  }
  const payload = request.decode(reader)
  for (const resource of payload.resourceSpans)
    for (const scope of resource.scopeSpans)
      for (const span of scope.spans) {
        span.traceId = hex(span.traceId, 16)
        span.spanId = hex(span.spanId, 8)
        span.parentSpanId = span.parentSpanId.length ? hex(span.parentSpanId, 8) : ''
        if (!Number(span.startTimeUnixNano) || !Number(span.endTimeUnixNano))
          throw Error('Missing timestamp')
      }
  return payload
}

export async function tracePayload(buffer, binary, encoding = 'identity') {
  if (encoding === 'gzip') {
    try {
      buffer = await unzip(buffer, { maxOutputLength: traceLimit })
    } catch (err) {
      if (err.code === 'ERR_BUFFER_TOO_LARGE') throw new ApiError(413, 'Trace batch exceeds 4 MiB')
      throw err
    }
  } else if (encoding !== 'identity') throw new ApiError(415, 'Use gzip or identity')
  return binary ? fromProtobuf(buffer) : JSON.parse(buffer.toString())
}
