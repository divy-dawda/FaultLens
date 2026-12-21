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
  constructor(database, origin, { signupCode, publicSignup, railway, codes }) {
    this.codes = codes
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
      CREATE TABLE IF NOT EXISTS verified_emails(
        owner TEXT PRIMARY KEY REFERENCES users(id), verified INTEGER NOT NULL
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
      CREATE TABLE IF NOT EXISTS repositories(
        project TEXT REFERENCES projects(id) ON DELETE CASCADE, service TEXT NOT NULL,
        repo TEXT NOT NULL, PRIMARY KEY(project,service)
      );
    `)
    this.lookup = this.db.prepare(
      'SELECT users.id,email,expires FROM sessions JOIN users ON sessions.owner=users.id ' +
        (codes ? 'JOIN verified_emails ON verified_emails.owner=users.id ' : '') +
        'WHERE digest=? AND expires>?',
    )
    this.findUser = this.db.prepare(
      'SELECT users.*, verified FROM users LEFT JOIN verified_emails ON owner=users.id WHERE email=?',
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

  async deleteAccount(req, res, input) {
    const user = this.require(req)
    const attempts = this.throttle(req, false)
    if (
      typeof input?.confirmEmail !== 'string' ||
      input.confirmEmail.trim().toLowerCase() !== user.email
    )
      throw new ApiError(400, 'Enter your signed-in email address to confirm deletion.')
    this.validatePassword(input.password)
    const current = this.findUser.get(user.email)
    const hash = await this.hashPassword(input.password, current.salt)
    if (!timingSafeEqual(hash, Buffer.from(current.password_hash, 'hex')))
      throw new ApiError(403, 'Current password is incorrect.')

    // Use only the session owner. Logout or a password reset during scrypt cancels deletion.
    const projects = []
    this.database.transaction(() => {
      if (this.require(req).id !== user.id || this.findUser.get(user.email)?.salt !== current.salt)
        throw new ApiError(401, 'Sign in again to continue.')
      for (const row of this.db.prepare('SELECT id FROM projects WHERE owner=?').all(user.id)) {
        projects.push(row.id)
        this.db.prepare('DELETE FROM traces WHERE source=?').run(row.id)
        this.db.prepare('DELETE FROM incidents WHERE source=?').run(row.id)
        this.db.prepare('DELETE FROM detector WHERE source=?').run(row.id)
        this.db.prepare('DELETE FROM ingest_keys WHERE project=?').run(row.id)
      }
      this.db.prepare('DELETE FROM projects WHERE owner=?').run(user.id)
      this.db.prepare('DELETE FROM sessions WHERE owner=?').run(user.id)
      this.db.prepare('DELETE FROM verified_emails WHERE owner=?').run(user.id)
      this.db.prepare('DELETE FROM users WHERE id=?').run(user.id)
    })
    this.codes?.forget(user.email)
    attempts.count--
    this.cookie(res, '')
    return { owner: user.id, projects }
  }

  client(req) {
    const forwarded = req.headers['x-real-ip']
    return this.railway && isIP(forwarded) ? forwarded : req.socket.remoteAddress
  }

  throttle(req, signup) {
    const ip = this.client(req)
    const now = Date.now()
    for (const [k, a] of this.attempts) if (a.until <= now) this.attempts.delete(k)
    const attempts = this.attempts.get(ip) || { count: 0, signups: 0, until: now + 60000 }
    if (attempts.count >= 12) throw new ApiError(429, 'Too many attempts. Try again in one minute.')
    if (this.publicSignup && signup && attempts.signups >= 5)
      throw new ApiError(429, 'Too many registrations. Try again in one minute.')
    if ((this.publicSignup || this.codes) && this.activeHashes >= 3)
      throw new ApiError(429, 'Sign-in is busy. Try again in one minute.')
    attempts.count++
    this.attempts.set(ip, attempts)
    return attempts
  }

  address(input, signup) {
    if (signup && this.signupCode) {
      const supplied = typeof input?.code === 'string' ? input.code : ''
      if (!timingSafeEqual(Buffer.from(digest(supplied)), Buffer.from(digest(this.signupCode))))
        throw new ApiError(403, 'Enter a valid registration code from your administrator.')
    }
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || /[\x00-\x1f\x7f]/.test(email))
      throw new ApiError(400, 'Enter a valid email address.')
    return email
  }

  requestCode(req, input) {
    if (!this.codes) throw new ApiError(503, 'Email delivery is not configured.')
    const purpose = input?.purpose
    if (purpose !== 'signup' && purpose !== 'reset') throw new ApiError(400, 'Invalid code request.')
    const attempts = this.throttle(req, false)
    const email = this.address(input, purpose === 'signup')
    const user = this.findUser.get(email)
    this.codes.request(this.client(req), email, purpose, purpose === 'signup' ? !user : !!user?.verified)
    attempts.count--
  }

  validatePassword(password) {
    if (typeof password !== 'string' || password.length < 12 || password.length > 256)
      throw new ApiError(400, 'Use a password with 12 to 256 characters.')
  }

  async hashPassword(password, salt) {
    this.activeHashes++
    try {
      return await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
    } finally {
      this.activeHashes--
    }
  }

  async resetPassword(req, input) {
    if (!this.codes) throw new ApiError(503, 'Email delivery is not configured.')
    const attempts = this.throttle(req, false)
    const email = this.address(input, false)
    this.validatePassword(input.password)
    this.codes.consume(email, 'reset', input.otp)
    const user = this.findUser.get(email)
    if (!user?.verified) throw new ApiError(400, 'Invalid or expired code.')
    const salt = random()
    const hash = await this.hashPassword(input.password, salt)
    this.database.transaction(() => {
      this.db
        .prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?')
        .run(salt, hash.toString('hex'), user.id)
      this.db.prepare('DELETE FROM sessions WHERE owner=?').run(user.id)
    })
    attempts.count--
  }

  async authenticate(req, res, input, signup) {
    const now = Date.now()
    const attempts = this.throttle(req, signup)
    const email = this.address(input, signup)
    this.validatePassword(input.password)
    if (signup) {
      this.codes?.consume(email, 'signup', input.otp)
      attempts.signups++
    }
    const existing = this.findUser.get(email)
    const salt = existing?.salt || random()
    const hash = await this.hashPassword(input.password, salt)
    if (!signup) {
      // A concurrent reset may have changed the password during scrypt.
      if (
        !existing ||
        !timingSafeEqual(hash, Buffer.from(existing.password_hash, 'hex')) ||
        this.findUser.get(email)?.salt !== salt
      )
        throw new ApiError(401, 'Email or password is incorrect.')
      if (this.codes && !existing.verified) {
        if (input.otp === undefined) {
          this.codes.request(this.client(req), email, 'verify', true)
          attempts.count--
          return null
        }
        this.codes.consume(email, 'verify', input.otp)
      }
    }
    const owner = existing?.id || randomUUID()
    const token = random()
    this.database.transaction(() => {
      if (signup) {
        const inserted = this.db
          .prepare('INSERT OR IGNORE INTO users VALUES(?,?,?,?)')
          .run(owner, email, salt, hash.toString('hex'))
        if (!inserted.changes) throw new ApiError(409, 'Could not create this account. Try signing in.')
      }
      if (this.codes && !existing?.verified) {
        this.db.prepare('INSERT INTO verified_emails VALUES(?,?)').run(owner, now)
        this.db.prepare('DELETE FROM sessions WHERE owner=?').run(owner)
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
    const repositories = this.db.prepare(
      'SELECT service,repo FROM repositories WHERE project=? ORDER BY service',
    )
    const keys = this.db.prepare(
      'SELECT id,hint,created FROM ingest_keys WHERE project=? ORDER BY created DESC',
    )
    return this.db
      .prepare('SELECT id,name,created FROM projects WHERE owner=? ORDER BY created DESC')
      .all(user.id)
      .map((p) => ({ ...p, keys: keys.all(p.id), repositories: repositories.all(p.id) }))
  }
  repository(user, project, { service, repo }) {
    if (project === 'demo' || !this.owns(user, project)) throw new ApiError(404, 'Project not found.')
    if (
      typeof service !== 'string' ||
      !service.trim() ||
      service.length > 160 ||
      /[\x00-\x1f]/.test(service)
    )
      throw new ApiError(400, 'Enter the service name as reported by your application.')
    service = service.trim()
    if (repo === null) {
      this.db.prepare('DELETE FROM repositories WHERE project=? AND service=?').run(project, service)
      return {}
    }
    if (typeof repo !== 'string') throw new ApiError(400, 'Enter a GitHub repository.')
    repo = repo
      .trim()
      .replace(/^https:\/\/github\.com\//i, '')
      .replace(/\/$/, '')
      .replace(/\.git$/i, '')
    if (!/^[a-z\d][a-z\d-]{0,38}\/[\w.-]{1,100}$/i.test(repo) || /\/\.+$/.test(repo))
      throw new ApiError(400, 'Enter owner/repository or a GitHub repository URL.')
    const links = this.db.prepare('SELECT service FROM repositories WHERE project=?').all(project)
    if (links.length >= 50 && !links.some((l) => l.service === service))
      throw new ApiError(409, 'This project already has 50 linked services.')
    this.db.prepare('INSERT OR REPLACE INTO repositories VALUES(?,?,?)').run(project, service, repo)
    return {}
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
