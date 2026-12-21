// Never use a mutable branch for an incident. Walk only the recorded parent
// chain if the operation itself has no frame (e.g. an external service).
export function locate(item, repositories = []) {
  const spans = item.trace.spans
  let span = spans.find((s) => s.id === item.detection.spanId)
  if (!span || span.service !== item.service) return
  for (let depth = 0; span && depth < spans.length; depth++) {
    if (span.source) {
      const frame = span.source
      const repo = repositories.find((r) => r.service === frame.service)?.repo
      const kind =
        depth || frame.kind === 'caller'
          ? 'Caller frame'
          : frame.kind === 'exception'
            ? 'Exception frame'
            : 'Call site'
      const url =
        repo && frame.sha
          ? 'https://github.com/' +
            repo +
            '/blob/' +
            frame.sha +
            '/' +
            encodePath(frame.path) +
            '#L' +
            frame.line
          : undefined
      return { ...frame, kind, repo, url }
    }
    span = spans.find((s) => s.id === span.parent)
  }
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/')

// Only an added line in the newest patch for this exact path can be marked
// as changed. Context lines around a change do not count.
export function addedLine(patch, line) {
  if (!patch) return false
  let cursor
  for (const row of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row)
    if (hunk) cursor = Number(hunk[1])
    else if (cursor !== undefined && (row.startsWith('+') || row.startsWith(' '))) {
      if (cursor === line) return row.startsWith('+')
      cursor++
    }
  }
  return false
}

async function request(url, signal, raw = false) {
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' },
  })
  if (response.status === 403 || response.status === 429)
    throw Error('GitHub limited this request. Try again later or open the file directly.')
  if (!response.ok)
    throw Error('GitHub could not return this public file. Check access, path and revision.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0,
    text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 1024 * 1024) throw Error('Preview exceeds 1 MiB. Open the file on GitHub.')
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    await reader.cancel()
  }
  return raw ? text : JSON.parse(text)
}

export async function preview(frame, signal) {
  const { repo, sha, path, line } = frame
  if (!frame.url || !repo || !sha)
    throw Error('Link a repository and record the deployed revision first.')
  const base = 'https://api.github.com/repos/' + repo
  const file = await request(base + '/contents/' + encodePath(path) + '?ref=' + sha, signal, true)
  const lines = file.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (file.includes('\0') || line > lines.length)
    throw Error('The recorded line is unavailable. Check the revision, path and source maps.')
  const start = Math.max(1, line - 3)
  const result = {
    lines: lines
      .slice(start - 1, line + 3)
      .map((text, index) => ({ number: start + index, text: text.slice(0, 500) })),
    commits: [],
    changed: false,
  }
  try {
    const list = await request(
      base + '/commits?' + new URLSearchParams({ sha, path, per_page: '3' }),
      signal,
    )
    result.commits = list
      .filter((c) => /^[a-f0-9]{40}$/.test(c.sha))
      .map((c) => ({
        sha: c.sha,
        title: c.commit.message.split('\n')[0].slice(0, 120),
        date: c.commit.committer?.date?.slice(0, 10),
      }))
    if (result.commits.length) {
      const detail = await request(base + '/commits/' + result.commits[0].sha, signal)
      result.changed = addedLine(detail.files?.find((f) => f.filename === path)?.patch, line)
    }
  } catch {
    result.warning = 'Some commit information is unavailable.'
  }
  return result
}
