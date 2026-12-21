// Keep only a project-relative location. Never store the stack, runtime root
// or exception body. Ignore malformed source metadata without dropping spans.
function value(attrs, key) {
  const v = attrs?.find((a) => a?.key === key)?.value
  return v?.stringValue ?? v?.intValue
}
export function buildInfo(attrs) {
  const sha = value(attrs, 'vcs.ref.head.revision') ?? value(attrs, 'service.version')
  const root = value(attrs, 'faultlens.source.root')
  return {
    sha:
      typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha) && !/^0+$/.test(sha)
        ? sha.toLowerCase()
        : undefined,
    root: typeof root === 'string' ? root.replaceAll('\\', '/').replace(/\/+$/, '') : '',
  }
}
function location(build, service, path, line, fn, kind) {
  if (typeof path !== 'string' || path.length > 1024) return
  path = path
    .replaceAll('\\', '/')
    .replace(/^file:\/\/(?=\/)/, '')
    .replace(/^\/([A-Za-z]:\/)/, '$1')
    .replace(/^\.\//, '')
  if (build.root && path.startsWith(build.root + '/')) path = path.slice(build.root.length + 1)
  if (
    path.length > 240 ||
    !/\.(?:[cm]?[jt]sx?|py|go|rb|php|cs|java|kt|scala|rs|cpp|c|h|swift)$/i.test(path) ||
    path
      .split('/')
      .some(
        (p) =>
          !/^[\w@+()-][\w@+.() -]*$/.test(p) ||
          /^(node_modules|site-packages|vendor|__pycache__)$/i.test(p),
      )
  )
    return
  if (!/^\d{1,7}$/.test(String(line)) || Number(line) < 1) return
  const name = typeof fn === 'string' && /^[\w$.:<>-]{1,100}$/.test(fn) ? fn : undefined
  return { service, path, line: Number(line), fn: name, kind, sha: build.sha }
}

export function codeLocation(span, service, build) {
  const attrs = span.attributes
  if (Array.isArray(attrs)) {
    const direct = location(
      build,
      service,
      value(attrs, 'code.file.path') ?? value(attrs, 'code.filepath'),
      value(attrs, 'code.line.number') ?? value(attrs, 'code.lineno'),
      value(attrs, 'code.function.name') ?? value(attrs, 'code.function'),
      value(attrs, 'faultlens.source.kind') === 'exception' ? 'exception' : 'call',
    )
    if (direct) return direct
  }
  if (!Array.isArray(span.events)) return
  for (const event of span.events.slice(0, 8)) {
    if (event?.name !== 'exception' || !Array.isArray(event.attributes)) continue
    const stack = value(event.attributes, 'exception.stacktrace')
    if (typeof stack !== 'string') continue
    const lines = stack.slice(0, 8192).split(/\r?\n/)
    // Python tracebacks list the innermost frame last.
    if (lines.some((l) => /^\s*File "/.test(l))) lines.reverse()
    for (const line of lines) {
      const python = /^\s*File "([^"]+)", line (\d+), in (\S+)/.exec(line)
      const node = /^\s*at (?:(?:async )?([\w.$<>]+) \()?(.+?):(\d+):\d+\)?$/.exec(line)
      const result = python
        ? location(build, service, python[1], python[2], python[3], 'exception')
        : node && location(build, service, node[2], node[3], node[1], 'exception')
      if (result) return result
    }
  }
}
