import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { isIP } from 'node:net'

const derive = promisify(scrypt)
const random = () => randomBytes(32).toString('base64url')
const digest = (token) => createHash('sha256').update(token).digest('hex')
const lifetime = 7 * 24 * 3600
const cookieName = 'faultlens_session'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export class Accounts {
  attempts = new Map()
  activeHashes = 0
  constructor(database, origin, { signupCode, publicSignup, railway }) {
    this.signupCode = signupCode
    this.publicSignup = publicSignup
    this.railway = railway
    this.database = database
    this.db = database.db
    this.secure = origin.startsWith('https://')
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users(
        id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,salt TEXT NOT NULL, password_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions(
        digest TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS expires ON sessions(expires);
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL COLLATE NOCASE,
        created INTEGER NOT NULL, UNIQUE(owner,name)
      );
      CREATE TABLE IF NOT EXISTS ingest_keys(
        id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects(id),digest TEXT UNIQUE NOT NULL,
        hint TEXT NOT NULL, created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS project_keys ON ingest_keys(project);
    `)
    this.lookup = this.db.prepare(
      'SELECT users.id,email,expires FROM sessions JOIN users ON owner=users.id WHERE digest=? AND expires>?',
    )
    this.findKey = this.db.prepare('SELECT project FROM ingest_keys WHERE digest=?')
  }

  sessionId(req) {
    const token = req.headers.cookie
      ?.split(';')
      .map((p) => p.trim())
      .find((p) => p.startsWith(cookieName + '='))
    return digest(token?.slice(cookieName.length + 1) || '')
  }

  session(id) {
    return this.lookup.get(id, Date.now())
  }
  require(req) {
    const user = this.session(this.sessionId(req))
    if (!user) throw new ApiError(401, 'Sign in to continue.')
    return user
  }
  cookie(res, token) {
    res.setHeader(
      'Set-Cookie',
      cookieName +
        '=' +
        token +
        '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
        (token ? lifetime : 0) +
        (this.secure ? '; Secure' : ''),
    )
  }
  logout(req, res) {
    this.db.prepare('DELETE FROM sessions WHERE digest=?').run(this.sessionId(req))
    this.cookie(res, '')
  }

  async authenticate(req, res, input, signup) {
    const forwarded = req.headers['x-real-ip']
    const ip = this.railway && isIP(forwarded) ? forwarded : req.socket.remoteAddress
    const now = Date.now()
    for (const [k, a] of this.attempts) if (a.until <= now) this.attempts.delete(k)
    const attempts = this.attempts.get(ip) || { count: 0, signups: 0, until: now + 60000 }
    if (attempts.count >= 12) throw new ApiError(429, 'Too many attempts. Try again in one minute.')
    if (this.publicSignup && signup && attempts.signups >= 5)
      throw new ApiError(429, 'Too many registrations. Try again in one minute.')
    if (this.publicSignup && this.activeHashes >= 3)
      throw new ApiError(429, 'Sign-in is busy. Try again in one minute.')
    attempts.count++
    this.attempts.set(ip, attempts)
    if (signup && this.signupCode) {
      const supplied = typeof input?.code === 'string' ? input.code : ''
      if (!timingSafeEqual(Buffer.from(digest(supplied)), Buffer.from(digest(this.signupCode))))
        throw new ApiError(403, 'Enter a valid registration code from your administrator.')
    }
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
    const password = input?.password
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
      throw new ApiError(400, 'Enter a valid email address.')
    if (typeof password !== 'string' || password.length < 12 || password.length > 256)
      throw new ApiError(400, 'Use a password with 12 to 256 characters.')
    const existing = this.db.prepare('SELECT * FROM users WHERE email=?').get(email)
    const salt = existing?.salt || random()
    let hash
    if (signup) attempts.signups++
    this.activeHashes++
    try {
      hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
    } finally {
      this.activeHashes--
    }
    const owner = existing?.id || randomUUID()
    const token = random()
    this.database.transaction(() => {
      if (signup) {
        const inserted = this.db
          .prepare('INSERT OR IGNORE INTO users VALUES(?,?,?,?)')
          .run(owner, email, salt, hash.toString('hex'))
        if (!inserted.changes) throw new ApiError(409, 'Could not create this account. Try signing in.')
      } else if (!existing || !timingSafeEqual(hash, Buffer.from(existing.password_hash, 'hex'))) {
        throw new ApiError(401, 'Email or password is incorrect.')
      }
      this.db.prepare('DELETE FROM sessions WHERE digest=? OR expires<=?').run(this.sessionId(req), now)
      this.db
        .prepare('INSERT INTO sessions VALUES(?,?,?)')
        .run(digest(token), owner, now + lifetime * 1000)
    })
    attempts.count--
    this.cookie(res, token)
    return { id: owner, email, expires: now + lifetime * 1000 }
  }

  owns(user, project) {
    return (
      project === 'demo' ||
      !!this.db.prepare('SELECT 1 FROM projects WHERE id=? AND owner=?').get(project, user.id)
    )
  }
  projects(user) {
    const keys = this.db.prepare(
      'SELECT id,hint,created FROM ingest_keys WHERE project=? ORDER BY created DESC',
    )
    return this.db
      .prepare('SELECT id,name,created FROM projects WHERE owner=? ORDER BY created DESC')
      .all(user.id)
      .map((p) => ({ ...p, keys: keys.all(p.id) }))
  }
  create(user, name) {
    const id = randomUUID()
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.trim().length > 60 ||
      name.trim().toLowerCase() === 'demo store'
    )
      throw new ApiError(400, 'Choose a unique project name between 1 and 60 characters.')
    let key
    this.database.transaction(() => {
      if (
        this.publicSignup &&
        this.db.prepare('SELECT count(*) AS n FROM projects WHERE owner=?').get(user.id).n >= 5
      )
        throw new ApiError(409, 'This server allows five projects per account.')
      const created = this.db
        .prepare('INSERT OR IGNORE INTO projects VALUES(?,?,?,?)')
        .run(id, user.id, name.trim(), Date.now())
      if (!created.changes) throw new ApiError(409, 'A project with this name already exists.')
      key = this.issue(user, id)
    })
    return { id, ...key }
  }
  issue(user, project) {
    if (project === 'demo' || !this.owns(user, project)) throw new ApiError(404, 'Project not found.')
    if (
      this.publicSignup &&
      this.db.prepare('SELECT count(*) AS n FROM ingest_keys WHERE project=?').get(project).n >= 5
    )
      throw new ApiError(409, 'This project has five active keys. Revoke a key before creating another.')
    const token = 'fl_' + random()
    const keyId = randomUUID()
    this.db
      .prepare('INSERT INTO ingest_keys VALUES(?,?,?,?,?)')
      .run(keyId, project, digest(token), token.slice(-6), Date.now())
    return { keyId, token }
  }
  revoke(user, project, keyId) {
    if (
      !this.owns(user, project) ||
      !this.db.prepare('DELETE FROM ingest_keys WHERE project=? AND id=?').run(project, keyId).changes
    )
      throw new ApiError(404, 'Key not found.')
  }
  destination(req) {
    const key = req.headers['x-faultlens-key']
    const project = key && this.findKey.get(digest(key))?.project
    if (!project) throw new ApiError(401, 'A valid project ingestion key is required.')
    return project
  }
}
