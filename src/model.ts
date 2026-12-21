import { useEffect, useState } from 'react'
import { analysisReport } from './diagnosis'
import { locate } from './github'
import type { Project } from './Account'
export type SourceFrame = {
  service: string
  path: string
  line: number
  fn?: string
  sha?: string
  kind: 'exception' | 'call' | 'caller'
}
export type Span = {
  source?: SourceFrame
  type?: 'database' | 'api' | 'cache' | 'messaging' | 'rpc'
  service: string
  id: string
  parent: string
  name: string
  start: number
  ms: number
  error: boolean
  message: string
}
export type Trace = { id: string; root: Span; spans: Span[]; seed: boolean }
export const dependencyFailed = (t: Trace) =>
  t.spans.some((s) => (s.type || s.service !== t.root.service) && s.error)
export const serviceType = (s: Service) =>
  s.type
    ? { database: 'Database', api: 'External API', cache: 'Cache', messaging: 'Messaging', rpc: 'RPC' }[
        s.type
      ]
    : 'Service'
type Baseline = { median: number | null; limit: number; samples: number; operation: string }
export type ReplayEvent = {
  at: number
  kind: 'signal' | 'caller' | 'detected' | 'impact' | 'resolved'
  service: string
  label: string
  detail: string
  ms?: number
  hits: number
  traceId: string
}
export type Service = {
  type?: Span['type']
  category?: string
  calls?: {
    count: number
    ms: number
    errors: number
    last: number
    callers: string[]
    operations: { name: string; count: number; errors: number; ms: number }[]
  }
  errors: number
  name: string
  ms: number
  liveMs: number | null
  state: 'healthy' | 'degraded' | 'down'
  count: number
}
export type Incident = {
  id: string
  start: number
  last: number
  end?: number
  hits: number
  critical: boolean
  service: string
  title: string
  reason: string
  path: string[]
  trace: Trace
  events: ReplayEvent[]
  detection: Baseline & {
    spanId?: string
    rule: string
    explanation: string
    observed: number
    evidence?: { detail: string; caller?: string; handled: boolean; calls: number }
  }
}
export type Snapshot = {
  minutes: number
  now: number
  count: number
  services: Service[]
  links: string[][]
  traces: Trace[]
  metrics: number[]
  previous: number[]
  history: number[][]
  incidents: Incident[]
  fault: string
  baselines: (Baseline & { service: string })[]
}
export const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour12: false })
export const latency = (ms: number) => (ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : ms + ' ms')
export function age(ms: number) {
  return ms < 60000 ? Math.max(0, Math.floor(ms / 1000)) + 's ago' : Math.floor(ms / 60000) + 'm ago'
}
export function useFeed(source: string, minutes: number, paused: boolean, userId: string) {
  const [frame, setFrame] = useState<{ source: string; data: Snapshot }>()
  const [live, setLive] = useState(false)
  useEffect(() => {
    if (paused) return
    let closed = false,
      socket: WebSocket,
      retry: number
    function connect() {
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss://' : 'ws://') +
          location.host +
          '/live?user=' +
          encodeURIComponent(userId) +
          '&source=' +
          source +
          '&minutes=' +
          minutes,
      )
      socket.onmessage = (e) => {
        if (!closed) {
          setFrame({ source, data: JSON.parse(e.data) })
          setLive(true)
        }
      }
      socket.onclose = (e) => {
        if (!closed) {
          setLive(false)
          if (e.code === 4001) {
            window.dispatchEvent(new Event('signedout'))
            return
          }
          retry = window.setTimeout(connect, 1500)
        }
      }
    }
    connect()
    return () => {
      closed = true
      socket.close()
      clearTimeout(retry)
    }
  }, [source, minutes, paused, userId])
  const data = frame?.source === source && frame.data.minutes === minutes ? frame.data : undefined
  return { data, live }
}
export function download(i: Incident, incidents: Incident[], repositories?: Project['repositories']) {
  const source = locate(i, repositories)
  const stamp = (t: number) => new Date(t).toISOString()
  const text = [
    '# FaultLens incident report',
    i.id + ' · ' + i.title,
    i.end ? 'Resolved' : 'Active',
    'Detected ' + stamp(i.start),
    'Last affected request ' + stamp(i.last),
    ...(i.end ? ['Recovered ' + stamp(i.end)] : []),
    '',
    '## Probable cause',
    i.service + ' — ' + i.reason,
    'Affected requests observed: ' + i.hits,
    'Path: ' + i.path.join(' → '),
    '',
    ...analysisReport(i, incidents),
    ...(source
      ? [
          '',
          '## Code location',
          source.kind +
            ' · ' +
            source.service +
            ' · ' +
            source.path +
            ':' +
            source.line +
            (source.fn ? ' · ' + source.fn : ''),
          ...(source.sha ? ['Reported revision ' + source.sha] : []),
          ...(source.url ? ['[Open on GitHub](<' + source.url + '>)'] : []),
          'This location identifies a recorded frame. Verify causality before editing.',
        ]
      : []),
    '',
    '## Detection',
    i.detection.rule + ' — ' + i.detection.explanation,
    ...(i.detection.evidence ? [i.detection.evidence.detail] : []),
    ...(!i.critical
      ? [
          'Baseline median: ' + (i.detection.median === null ? 'Learning' : latency(i.detection.median)),
          'Threshold: ' + latency(i.detection.limit) + ' · Observed: ' + latency(i.detection.observed),
        ]
      : []),
    '',
    '## Incident timeline',
    ...i.events.map((e) => '- ' + stamp(e.at) + ' · ' + e.label + ' · ' + e.detail + ' · ' + e.traceId),
    '',
    '## Evidence',
    'Trace ' + i.trace.id,
    ...i.trace.spans.map(
      (s) =>
        '- ' +
        s.service +
        ' · ' +
        s.name +
        ' · ' +
        latency(s.ms) +
        ' · ' +
        (s.error ? s.message || 'Error' : 'OK'),
    ),
    '',
    'Heuristic diagnosis from repeated errors or delays. Verify before remediation.',
  ].join('\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
  link.download = 'FaultLens-' + i.id + '.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
