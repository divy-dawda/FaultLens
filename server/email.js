import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { ApiError } from './accounts.js'

const minute = 60_000
const subjects = {
  signup: 'Verify your email to create your FaultLens account',
  verify: 'Verify your email to sign in to FaultLens',
  reset: 'Reset your FaultLens password',
}

export function brevoMailer(env, origin) {
  const key = env.BREVO_API_KEY?.trim()
  const sender = env.FAULTLENS_EMAIL_FROM?.trim()
  if (!key && !sender) return null
  if (!key || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender || ''))
    throw Error('Configure both BREVO_API_KEY and FAULTLENS_EMAIL_FROM')
  return async (email, purpose, content) => {
    const subject = purpose === 'incident' ? content.subject : subjects[purpose]
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { 'api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'FaultLens', email: sender },
        to: [{ email }],
        subject,
        textContent:
          purpose === 'incident'
            ? content.text
            : [
                subject,
                'Your single-use code is ' + content + '. It expires in 10 minutes.',
                'Enter it only on ' + origin + '. Never share this code with anyone.',
                'If you did not request this code, you can ignore this email.',
              ].join('\n\n'),
      }),
    })
    await response.body?.cancel()
    if (!response.ok)
      throw Object.assign(Error('Mail provider rejected delivery'), { status: response.status })
  }
}

// Codes and their signing key last only for the life of the single server process.
// The sending budget survives restarts and stores neither addresses nor codes.
export class EmailCodes {
  secret = randomBytes(32)
  challenges = new Map()
  requests = new Map()

  constructor(db, send) {
    this.db = db
    this.send = send
    db.exec('CREATE TABLE IF NOT EXISTS mail_budget(sent INTEGER NOT NULL)')
  }

  digest(id, code) {
    return createHmac('sha256', this.secret)
      .update(JSON.stringify([id, code]))
      .digest()
  }

  forget(email) {
    for (const purpose of Object.keys(subjects)) {
      const id = purpose + ':' + email
      this.challenges.delete(id)
      this.requests.delete(id)
    }
  }

  request(ip, email, purpose, eligible) {
    const now = Date.now()
    for (const [key, times] of this.requests)
      if (times.at(-1) <= now - 60 * minute) this.requests.delete(key)
    for (const [key, value] of this.challenges) if (value.expires <= now) this.challenges.delete(key)
    const recent = (key, minutes) =>
      (this.requests.get(key) || []).filter((t) => t > now - minutes * minute)
    const client = 'ip:' + ip
    const addresses = recent(client, 10)
    if (addresses.length >= 10) throw new ApiError(429, 'Too many code requests. Try again later.')
    this.requests.set(client, [...addresses, now])
    const id = purpose + ':' + email
    const times = recent(id, 60)
    if (times.at(-1) > now - minute)
      throw new ApiError(429, 'Wait a minute before requesting another code.')
    if (times.length >= 5) throw new ApiError(429, 'Hourly code limit reached. Try again later.')
    this.requests.set(id, [...times, now])
    this.db.prepare('DELETE FROM mail_budget WHERE sent <= ?').run(now - 1440 * minute)
    if (this.db.prepare('SELECT count(*) AS n FROM mail_budget').get().n >= 250)
      throw new ApiError(503, 'The daily email limit has been reached. Try again later.')
    // Always acknowledge requests the same way, without waiting on the provider.
    if (!eligible) return
    this.db.prepare('INSERT INTO mail_budget VALUES (?)').run(now)
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const challenge = { hash: this.digest(id, code), expires: now + 10 * minute, remaining: 5 }
    this.challenges.set(id, challenge)
    this.send(email, purpose, code).catch(() => {
      if (this.challenges.get(id) === challenge) this.challenges.delete(id)
      console.error('FaultLens email delivery failed. Check the sender, API key and provider quota.')
    })
  }

  consume(email, purpose, code) {
    const id = purpose + ':' + email
    const challenge = this.challenges.get(id)
    if (challenge && challenge.expires > Date.now()) {
      const valid =
        typeof code === 'string' &&
        /^\d{6}$/.test(code) &&
        timingSafeEqual(challenge.hash, this.digest(id, code))
      if (valid || --challenge.remaining === 0) this.challenges.delete(id)
      if (valid) return
    } else this.challenges.delete(id)
    throw new ApiError(400, 'Invalid or expired code. Use the latest code or request a new one.')
  }
}
