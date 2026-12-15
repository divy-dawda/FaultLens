import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

const file = resolve(process.env.FAULTLENS_DB || 'data/faultlens.sqlite')
const directory = join(dirname(file), 'backups')
const destination = join(
  directory,
  'faultlens-' +
    new Date().toISOString().replaceAll(':', '-') +
    '-' +
    randomUUID().slice(0, 8) +
    '.sqlite',
)
process.umask(0o077)
const source = new DatabaseSync(file, { readOnly: true })
try {
  source.exec('PRAGMA busy_timeout=5000')
  source.prepare('SELECT id FROM traces LIMIT 1').get()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  source.prepare('VACUUM INTO ?').run(destination)
} finally {
  source.close()
}
const backup = new DatabaseSync(destination, { readOnly: true })
try {
  if (backup.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
    throw Error('SQLite backup failed verification')
} finally {
  backup.close()
}
console.log('Verified backup', destination)
