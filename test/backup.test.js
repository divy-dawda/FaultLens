import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Database } from '../server/storage.js'

test('backup captures a consistent live SQLite database and leaves the original running', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'faultlens-backup-'))
  const file = join(dir, 'test.sqlite')
  const live = new Database(file)
  t.after(() => {
    live.close()
    rmSync(dir, { recursive: true, force: true })
  })
  live.fault = 'none'
  const output = execFileSync(process.execPath, ['scripts/backup.js'], {
    env: { ...process.env, FAULTLENS_DB: file },
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.match(output, /Verified backup/)
  live.fault = 'changed'
  const files = readdirSync(join(dir, 'backups')).filter((name) => name.endsWith('.sqlite'))
  assert.equal(files.length, 1)
  const copy = new Database(join(dir, 'backups', files[0]))
  try {
    assert.equal(copy.fault, 'none')
    assert.equal(live.fault, 'changed')
  } finally {
    copy.close()
  }
})
