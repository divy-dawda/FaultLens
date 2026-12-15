import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { Database } from '../server/storage.js'
import { Accounts } from '../server/accounts.js'
import { brevoMailer, EmailCodes } from '../server/email.js'

const email = 'reader@example.invalid'
const origin = 'https://faultlens.example.invalid'
const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } }
const status = (code) => (error) => error.status === code
function fixture(t) {
  const db = new Database(':memory:')
  t.after(() => db.close())
  const inbox = []
  const codes = new EmailCodes(db.db, async (to, purpose, otp) => inbox.push({ to, purpose, otp }))
  const accounts = new Accounts(db, origin, { codes, publicSignup: true })
  const res = {
    setHeader(name, value) {
      assert.equal(name, 'Set-Cookie')
      this.cookie = value.split(';')[0]
    },
  }
  return { db, codes, accounts, inbox, res }
}

test('verified signup, recovery and session revocation preserve private projects', async (t) => {
  const { accounts, res, inbox } = fixture(t)
  const input = { email, password: randomBytes(24).toString('hex') }
  await assert.rejects(accounts.authenticate(req, res, input, true), status(400))
  accounts.requestCode(req, { email: email.toUpperCase(), purpose: 'signup' })
  assert.equal(inbox[0].to, email)
  assert.match(inbox[0].otp, /^\d{6}$/)
  assert.equal(accounts.findUser.get(email), undefined)
  const signup = { ...input, otp: inbox[0].otp }
  await assert.rejects(accounts.resetPassword(req, signup), status(400))
  const user = await accounts.authenticate(req, res, signup, true)
  const before = res.cookie
  await assert.rejects(accounts.authenticate(req, res, signup, true), status(400))
  const project = accounts.create(user, 'Private')
  await accounts.authenticate(req, res, input, false)
  const sessions = [before, res.cookie].map((cookie) => accounts.sessionId({ headers: { cookie } }))
  assert.ok(sessions.every((id) => accounts.session(id)))
  accounts.requestCode(req, { email: 'nobody@example.invalid', purpose: 'reset' })
  assert.equal(inbox.length, 1)
  accounts.requestCode(req, { email, purpose: 'reset' })
  assert.equal(inbox[1].purpose, 'reset')
  const reset = { email, otp: inbox[1].otp, password: randomBytes(24).toString('hex') }
  await assert.rejects(accounts.resetPassword(req, { ...reset, password: 'short' }), status(400))
  await accounts.resetPassword(req, reset)
  assert.ok(sessions.every((id) => !accounts.session(id)))
  await assert.rejects(accounts.resetPassword(req, reset), status(400))
  await assert.rejects(accounts.authenticate(req, res, input, false), status(401))
  const again = await accounts.authenticate(req, res, { email, password: reset.password }, false)
  assert.equal(again.id, user.id)
  assert.equal(accounts.projects(again)[0].id, project.id)
})

test('existing accounts require password and inbox before enabling recovery', async (t) => {
  const { db, accounts, res, inbox } = fixture(t)
  const legacy = new Accounts(db, origin, {})
  const input = { email, password: randomBytes(24).toString('hex') }
  const user = await legacy.authenticate(req, res, input, true)
  const prior = accounts.sessionId({ headers: { cookie: res.cookie } })
  assert.equal(accounts.session(prior), undefined)
  accounts.requestCode(req, { email, purpose: 'reset' })
  await assert.rejects(
    accounts.authenticate(req, res, { ...input, password: input.password + 'x' }, false),
    status(401),
  )
  assert.equal(inbox.length, 0)
  assert.equal(await accounts.authenticate(req, res, input, false), null)
  assert.equal(inbox[0].purpose, 'verify')
  const verified = { ...input, otp: inbox[0].otp }
  await assert.rejects(accounts.resetPassword(req, verified), status(400))
  assert.equal((await accounts.authenticate(req, res, verified, false)).id, user.id)
  assert.equal(accounts.session(prior), undefined)
  assert.ok(accounts.findUser.get(email).verified)
})

test('codes are bound to address and action, expire, rotate and stop after five mistakes', (t) => {
  const { codes, inbox } = fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const request = () => codes.request('test', email, 'signup', true)
  const use = (otp) => codes.consume(email, 'signup', otp)
  request()
  assert.throws(request, status(429))
  assert.throws(() => codes.consume('other@example.invalid', 'signup', inbox[0].otp), status(400))
  now += 60000
  request()
  if (inbox[0].otp !== inbox[1].otp) assert.throws(() => use(inbox[0].otp), status(400))
  use(inbox[1].otp)
  assert.throws(() => use(inbox[1].otp), status(400))
  now += 60000
  request()
  for (let i = 0; i < 5; i++) assert.throws(() => use('invalid'), status(400))
  assert.throws(() => use(inbox[2].otp), status(400))
  now += 60000
  request()
  now += 600000
  assert.throws(() => use(inbox[3].otp), status(400))
})

test('invite check precedes email and the delivery cap survives a restart', (t) => {
  const { db, accounts, inbox } = fixture(t)
  accounts.signupCode = randomBytes(32).toString('hex')
  const input = { email, purpose: 'signup' }
  assert.throws(() => accounts.requestCode(req, input), status(403))
  assert.equal(inbox.length, 0)
  accounts.requestCode(req, { ...input, code: accounts.signupCode })
  assert.equal(inbox.length, 1)
  const record = db.db.prepare('INSERT INTO mail_budget VALUES(?)')
  for (let i = 1; i < 250; i++) record.run(Date.now())
  const restarted = new EmailCodes(db.db, async () => assert.fail('Exceeded cap'))
  assert.throws(() => restarted.request('test', email, 'reset', true), status(503))
})

test('Brevo HTTPS request uses the configured sender and rejects failed delivery', async (t) => {
  const env = { BREVO_API_KEY: 'test', FAULTLENS_EMAIL_FROM: 'sender@example.invalid' }
  assert.equal(brevoMailer({}, origin), null)
  assert.throws(() => brevoMailer({ BREVO_API_KEY: 'test' }, origin))
  const send = brevoMailer(env, origin)
  let success = true
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email')
    assert.equal(options.headers['api-key'], 'test')
    const body = JSON.parse(options.body)
    assert.deepEqual(body.to, [{ email }])
    assert.equal(body.sender.email, env.FAULTLENS_EMAIL_FROM)
    assert.match(body.textContent, /012345/)
    return new Response(null, { status: success ? 201 : 401 })
  })
  await send(email, 'reset', '012345')
  success = false
  await assert.rejects(send(email, 'signup', '012345'), /rejected delivery/)
})
