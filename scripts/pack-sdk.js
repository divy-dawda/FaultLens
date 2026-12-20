import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

// npm supplies the CLI path, including on Windows. Only package the SDK directory.
const cwd = 'packages/node'
const manifest = JSON.parse(readFileSync(cwd + '/package.json', 'utf8'))
const output = execFileSync(
  process.execPath,
  [
    process.env.npm_execpath,
    'pack',
    '--json',
    '--ignore-scripts',
    '--pack-destination',
    resolve('public'),
  ],
  { cwd, encoding: 'utf8', windowsHide: true },
)
const [pkg] = JSON.parse(output)
assert.equal(pkg.name, manifest.name)
assert.equal(pkg.version, manifest.version)
assert.deepEqual(pkg.files.map((file) => file.path).sort(), [
  'README.md',
  'package.json',
  'register.d.mts',
  'register.mjs',
])
// Preserve the original standalone download without maintaining a second implementation.
copyFileSync(cwd + '/register.mjs', 'public/faultlens-node.mjs')
console.log(pkg.filename, pkg.integrity)
