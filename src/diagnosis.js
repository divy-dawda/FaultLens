import { patterns, unknown } from './runbooks.js'

// Fit a small, supervised nearest-neighbor model once per browser tab. The
// vocabulary is closed: project data never becomes training data.
const examples = patterns.flatMap((pattern) =>
  pattern.examples.map((text) => ({
    pattern,
    words: new Set(text.split(' ')),
  })),
)
const frequency = new Map()
for (const { words } of examples)
  for (const word of words) frequency.set(word, (frequency.get(word) || 0) + 1)

function vector(words) {
  const result = new Map()
  let squared = 0
  for (const word of new Set(words)) {
    if (!frequency.has(word)) continue
    const weight = 1 + Math.log((examples.length + 1) / (frequency.get(word) + 1))
    result.set(word, weight)
    squared += weight * weight
  }
  for (const [word, weight] of result) result.set(word, weight / Math.sqrt(squared))
  return result
}
const training = examples.map(({ pattern, words }) => ({ pattern, features: vector(words) }))
function classify(words) {
  const input = vector(words)
  const neighbors = training
    .map(({ pattern, features }) => {
      let similarity = 0
      for (const [word, weight] of features) similarity += weight * (input.get(word) || 0)
      return { pattern, similarity }
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3)
  const votes = new Map()
  for (const { pattern, similarity } of neighbors)
    votes.set(pattern, (votes.get(pattern) || 0) + similarity ** 4)
  const [[winner, score], runner] = [...votes].sort((a, b) => b[1] - a[1])
  const best = neighbors.find((n) => n.pattern === winner).similarity
  if (best < 0.56 || (runner && score < runner[1] * 1.2)) return unknown
  return winner
}

const types = new Map([
  ['database', /^(mongodb|postgresql|postgres|mysql|database|sqlite|mariadb|sql server|oracle)$/i],
  ['cache', /^(redis|memcached|cache)$/i],
])
// Clip child intervals to the parent and count concurrent calls once.
function uncovered(span, spans) {
  const children = spans
    .filter((s) => s.parent === span.id && s !== span)
    .sort((a, b) => a.start - b.start)
  if (!children.length) return
  let cursor = span.start,
    covered = 0
  for (const child of children) {
    const end = Math.min(span.start + span.ms, child.start + child.ms)
    covered += Math.max(0, end - Math.max(cursor, child.start))
    cursor = Math.max(cursor, end)
  }
  return span.ms - covered
}
function signal(item) {
  const d = item.detection
  const candidates = item.trace.spans.filter(
    (s) => s.service === item.service && s.error === item.critical,
  )
  // Older records predate spanId. Never substitute an upstream error message.
  const matching = candidates.filter(
    (s) => s.name === d.operation || (!s.name && d.operation === s.service),
  )
  const timed = matching.filter((s) => s.ms === d.observed)
  let span
  if (d.spanId) span = candidates.find((s) => s.id === d.spanId)
  else if (timed.length === 1) span = timed[0]
  else if (
    matching.length === 1 ||
    (d.evidence?.calls > 1 && matching.every((s) => s.type === matching[0].type))
  )
    span = matching[0]
  const type = span?.type || [...types].find(([, re]) => re.test(item.service))?.[0]
  if (!item.critical) {
    const gap = span && !type ? uncovered(span, item.trace.spans) : undefined
    if (gap > span?.ms / 2) return { span, gap, words: ['latency', 'uncovered'], specific: true }
    return { span, type, words: [type, 'latency', ...(d.evidence?.calls > 1 ? ['repeated'] : [])] }
  }
  const message = (span?.message || '').toLowerCase()
  const code = message.match(
    /(?:^|\bhttp(?:\/\d(?:\.\d)?)?\s*(?:status(?: code)?)?[ :=-]+)([45]\d\d)\b/,
  )?.[1]
  if (code)
    return {
      span,
      type,
      code,
      words: [frequency.has('http' + code) ? 'http' + code : code.startsWith('5') ? 'http5xx' : ''],
    }
  const terms = message
    .replace(/timed?\s+out/g, 'timeout')
    .replace(/mongo(serverselection|network)timeouterror/g, 'database timeout')
    .replace(/\b(db|sql|mongodb|postgresql)\b/g, 'database')
    .split(/[^a-z0-9]+/)
    .filter((w) => frequency.has(w) && !w.startsWith('http'))
  const specific = terms.some(
    (w) =>
      ![
        'api',
        'database',
        'rpc',
        'messaging',
        'cache',
        'connection',
        'operation',
        'failed',
        'failure',
        'error',
        'server',
        'service',
        'request',
        'client',
        'host',
      ].includes(w),
  )
  const words = specific ? terms : [type, 'error']
  if (specific && terms.includes('timeout') && type && type !== 'cache') words.push(type)
  return { span, type, words, specific }
}

export function analyze(item, incidents = []) {
  const d = item.detection
  const { span, type, code, words, specific, gap } = signal(item)
  const calls = d.evidence?.calls || 1
  const scoped = type || code || specific
  const pattern = span && scoped ? classify(words) : unknown
  const facts = []
  if (!span) facts.push('The saved trace does not identify a unique triggering span.')
  if (item.critical) {
    const cues = [...new Set(words)].filter(
      (w) =>
        w &&
        pattern.examples?.some((e) => e.split(' ').includes(w)) &&
        !['error', 'failed', 'failure', 'database', 'api', 'rpc', 'cache', 'messaging'].includes(w),
    )
    if (code) facts.push('The triggering span reported HTTP ' + code + '.')
    else if (specific && cues.length)
      facts.push('Matching error terms included ' + cues.slice(0, 4).join(', ') + '.')
    else facts.push('The triggering trace recorded a failure without a specific error match.')
    if (span && item.trace.root.id !== span.id)
      facts.push(
        item.trace.root.error
          ? 'The entry request also failed.'
          : 'The entry request completed without a recorded error.',
      )
  } else {
    if (gap)
      facts.push(
        gap +
          ' ms fell outside the recorded child spans. Missing instrumentation can also explain this gap.',
      )
    facts.push(
      (calls > 1 ? calls + ' calls took ' : 'The operation took ') +
        d.observed +
        ' ms against a ' +
        d.limit +
        ' ms threshold.' +
        (calls > 1 ? ' Overlapping time is counted once.' : ''),
    )
    facts.push(
      d.median === null
        ? 'The detector was still learning a baseline.'
        : 'The median was ' + d.median + ' ms across ' + d.samples + ' baseline samples.',
    )
  }
  const peers =
    span && item.trace.spans.some((s) => s.id !== span.id && s.parent === span.parent && s.error)
  if (peers) facts.push('Another operation under the same caller failed. Check for a shared cause.')
  const prior = incidents.filter(
    (i) =>
      i.start < item.start &&
      i.service === item.service &&
      i.detection.operation === d.operation &&
      i.critical === item.critical,
  )
  if (prior.length)
    facts.push(
      prior.length +
        ' earlier ' +
        (prior.length === 1 ? 'incident involved' : 'incidents involved') +
        ' this operation and incident type in retained history.',
    )
  const strength =
    pattern === unknown
      ? 'Limited evidence'
      : peers
        ? 'Mixed signals'
        : code || specific || calls > 1
          ? 'Specific signal'
          : 'Dependency type'
  return {
    id: pattern.id,
    title: pattern.title,
    strength,
    facts,
    check: pattern.check,
    fix: pattern.fix,
    verify: pattern.verify,
  }
}

export function analysisReport(item, incidents) {
  const result = analyze(item, incidents)
  return [
    '## AI-assisted analysis',
    result.title + ' · ' + result.strength,
    ...result.facts.map((f) => '- ' + f),
    '',
    '### What to check',
    result.check,
    '### Suggested fix',
    result.fix,
    '### Verify recovery',
    result.verify,
    '',
    'Local example-based classifier. Confirm the hypothesis before making changes.',
  ]
}
