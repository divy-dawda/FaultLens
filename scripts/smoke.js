import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
const base = new URL(process.argv[2] || 'http://127.0.0.1:4173').origin
async function check(path, status = 200) {
  const res = await fetch(base + path, { redirect: 'error', signal: AbortSignal.timeout(10000) })
  assert.equal(res.status, status, path + ' returned ' + res.status)
  return res.text()
}
assert.equal(JSON.parse(await check('/api/health')).ready, true)
const workspace = JSON.parse(await check('/api/workspace'))
assert.equal(workspace.user, null)
assert.deepEqual(workspace.projects, [])
const home = await check('/')
assert.match(home, /<h1>Trace failures/)
const docs = await check('/docs')
assert.match(await check('/docs/github'), /FAULTLENS_SOURCE_ROOT/)
assert.match(await check('/docs/analysis'), /nearest-neighbor classifier/)
assert.match(await check('/docs/alerts'), /Alert settings/)
await check('/api/projects/demo/alerts', 401)
const languages = await check('/docs/languages')
for (const text of ['opentelemetry-bootstrap', 'opentelemetry-javaagent.jar', 'otlptracehttp'])
  assert.ok(languages.includes(text))
const binary = await fetch(base + '/v1/traces', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-protobuf' },
  body: Buffer.alloc(0),
  redirect: 'error',
  signal: AbortSignal.timeout(10000),
})
assert.equal(binary.status, 401)
assert.equal(binary.headers.get('content-type'), 'application/x-protobuf')
assert.match(await check('/docs/express'), /monitorCommands/)
const guide = await check('/docs/discovery')
assert.match(guide, /FAULTLENS_SERVICE_NAME/)
assert.match(guide, /npm install faultlens-node/)
const archive = guide.match(/\/faultlens-node-\d+\.\d+\.\d+\.tgz/)?.[0]
assert.ok(archive, 'Missing SDK install link')
const pkg = await fetch(base + archive, { redirect: 'error', signal: AbortSignal.timeout(10000) })
assert.equal(pkg.status, 200)
assert.match(pkg.headers.get('content-type'), /application\/(?:x-)?gzip/)
const unpacked = gunzipSync(await pkg.arrayBuffer(), { maxOutputLength: 256 * 1024 })
assert.ok(unpacked.includes('package/register.mjs'))
assert.ok(unpacked.includes('package/register.d.mts'))
assert.match(await check('/faultlens-node.mjs'), /getNodeAutoInstrumentations/)
assert.match(await check('/faultlens-express.mjs'), /export function connectFaultLens/)
const routes = new Set([...docs.matchAll(/href="(\/docs(?:\/[a-z-]+)?)"/g)].map((m) => m[1]))
assert.ok(routes.size >= 10)
assert.match(await check('/robots.txt'), /Sitemap:/)
const sitemap = await check('/sitemap.xml')
const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
assert.deepEqual(new Set(paths), new Set(['/', ...routes]))
if (base.startsWith('https://')) {
  assert.equal(workspace.registrationCodeRequired, !process.argv.includes('--open'))
  assert.ok(sitemap.includes('<loc>' + base + '/</loc>'))
}
const pages = [home]
for (const route of routes) {
  const html = await check(route)
  assert.match(html, /<article>/)
  assert.match(html, /<meta name="description"/)
  pages.push(html)
}
const app = await check('/app?signup=1')
assert.match(app, /noindex/)
pages.push(app)
const assets = new Set(
  pages.flatMap((html) =>
    [...html.matchAll(/(?:href|src)="(\/(?:assets\/[^"]+|logo.svg))"/g)].map((m) => m[1]),
  ),
)
assert.ok(assets.size >= 4)
for (const asset of assets) await check(asset)
for (const path of ['/docs/missing-page', '/data/faultlens.sqlite', '/.env', '/server/main.js'])
  await check(path, 404)
console.log(
  'Verified health, guest access, landing page, ' +
    routes.size +
    ' guides, workspace, ' +
    assets.size +
    ' assets and private file exclusions at ' +
    base,
)
