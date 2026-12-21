import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Database,
  Globe2,
  Layers,
  Server,
  Box,
  Activity,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
} from 'lucide-react'
import './workspace.css'

export type Project = {
  repositories: { service: string; repo: string }[]
  id: string
  name: string
  count: number
  errors: number
  last: number
  appLast: number
  active: number
  keys: { id: string; created: number; hint: string }[]
}
type User = { email: string; id: string; expires: number }
type Session = {
  user: User | null
  projects: Project[]
  updated?: number
  registrationCodeRequired?: boolean
  emailVerification?: boolean
}
export type Account = {
  updated: number
  user: User
  projects: Project[]
  refresh: () => Promise<void>
  logout: () => Promise<void>
  deleteAccount: (confirmEmail: string, password: string) => Promise<void>
}
export async function api<T>(path: string, payload?: object): Promise<T> {
  const res = await fetch('/api/' + path, {
    method: payload ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  })
  const data = await res.json()
  if (!res.ok) {
    if (res.status === 401 && path !== 'login') window.dispatchEvent(new Event('signedout'))
    throw Error(data.error || 'Could not complete request.')
  }
  return data
}

function Illustration() {
  return (
    <div className="diagram" aria-hidden="true">
      <svg viewBox="0 0 480 234" fill="none">
        <g stroke="#377079" strokeWidth="1.4">
          <path d="M35 117 H445 M35 117 H80 Q100 117 100 97 V54 Q100 34 120 34 H360 Q380 34 380 54 V97 Q380 117 400 117 H445" />
          <path d="M35 117 H80 Q100 117 100 137 V180 Q100 200 120 200 H360 Q380 200 380 180 V137 Q380 117 400 117 H445" />
        </g>
        <path d="M35 117H445" stroke="#4de0c3" strokeWidth="2" strokeDasharray="5 5" />
        <circle cx="240" cy="117" r="62" fill="#2dd4bf" opacity=".08" />
        <circle cx="240" cy="117" r="48" fill="#2dd4bf" opacity=".15" />
        {[
          [35, 117, Globe2],
          [164, 34, Layers],
          [305, 200, Server],
          [445, 117, Database],
          [240, 117, Activity],
          [305, 34, Box],
          [164, 200, Layers],
        ].map(([x, y, Glyph], i) => {
          const Icon = Glyph as typeof Activity
          const main = i === 4,
            s = main ? 68 : 46
          return (
            <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
              <rect
                x={-s / 2}
                y={-s / 2}
                width={s}
                height={s}
                rx={main ? 18 : 12}
                fill={main ? '#13aa98' : '#10343e'}
                stroke={main ? '#59e1c6' : '#39707a'}
              />
              <Icon
                x={-s * 0.24}
                y={-s * 0.24}
                width={s * 0.48}
                height={s * 0.48}
                color={main ? 'white' : '#91e5d9'}
              />
            </g>
          )
        })}
      </svg>
    </div>
  )
}

type Mode = 'login' | 'signup' | 'reset'
function Login({
  signedIn,
  access,
  deleted,
}: {
  signedIn: (s: Session) => void
  access: Session
  deleted: boolean
}) {
  const [mode, setMode] = useState<Mode>(() =>
    new URLSearchParams(location.search).has('signup') ? 'signup' : 'login',
  )
  const [email, setEmail] = useState('')
  const [checking, setChecking] = useState(false)
  const [visible, show] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (deleted) setNotice('Your account and private projects have been deleted.')
  }, [deleted])
  const [remaining, setRemaining] = useState(0)
  const otp = useRef<HTMLInputElement>(null)
  const passwordField = useRef<HTMLInputElement>(null)
  const signup = mode === 'signup'
  const login = mode === 'login'
  const reset = mode === 'reset'
  const firstStep = access.emailVerification && !login && !checking
  const title = checking
    ? reset
      ? 'Reset your password'
      : 'Verify your email'
    : signup
      ? 'Create your account'
      : reset
        ? 'Forgot your password?'
        : 'Welcome back'
  useEffect(() => {
    document.title = title + ' · FaultLens'
  }, [title])
  useEffect(() => {
    if (!remaining) return
    const timer = setTimeout(() => setRemaining(remaining - 1), 1000)
    return () => clearTimeout(timer)
  }, [remaining])
  function switchMode(next: Mode) {
    if (passwordField.current) passwordField.current.value = ''
    setMode(next)
    setChecking(false)
    setRemaining(0)
    fail('')
    setNotice('')
    show(false)
    history.replaceState(null, '', '/app' + (next === 'signup' ? '?signup=1' : '') + location.hash)
  }
  function checkInbox() {
    if (otp.current) {
      otp.current.value = ''
      otp.current.focus()
    }
    setChecking(true)
    show(false)
    setRemaining(60)
  }
  async function submit(form: HTMLFormElement, resend = false) {
    if (busy || (resend && remaining)) return
    const { password, code, otp } = Object.fromEntries(new FormData(form))
    setBusy(true)
    fail('')
    setNotice('')
    try {
      if (!login && (firstStep || resend)) {
        await api('email-code', { email, purpose: mode, code })
        checkInbox()
        return
      }
      if (reset) {
        await api('reset-password', { email, password, otp })
        switchMode('login')
        setNotice('Password updated. Sign in with your new password.')
        return
      }
      const result = await api<Session | { verificationRequired: true }>(mode, {
        email,
        password,
        code,
        otp: resend ? undefined : otp,
      })
      if ('verificationRequired' in result) {
        checkInbox()
        return
      }
      history.replaceState(
        null,
        '',
        '/app' +
          (signup ? '#projects' : location.hash || (result.projects.length ? '#overview' : '#projects')),
      )
      signedIn(result)
    } catch (err) {
      fail((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="loginPage">
      <section className="pitch">
        <a className="wordmark" href="/">
          <img src="/logo.svg" alt="" />
          FaultLens
        </a>
        <div className="pitchBody">
          <Illustration />
          <h2>
            Trace a failure back
            <br />
            to its <span>source.</span>
          </h2>
          <p>
            Follow a request across services, spot unusual delays and replay incidents as they unfolded.
          </p>
        </div>
        <div className="edition">
          <ShieldCheck size={16} /> Self-hosted workspace
        </div>
      </section>
      <section className="loginPanel">
        <form
          key={mode}
          onSubmit={(e) => {
            e.preventDefault()
            void submit(e.currentTarget)
          }}
        >
          <a className="wordmark" href="/">
            <img src="/logo.svg" alt="" />
            FaultLens
          </a>
          <h1>{title}</h1>
          <p>
            {checking ? (
              <>
                {reset
                  ? 'If this address is verified, a reset code will arrive at '
                  : signup
                    ? 'If this address is available, a verification code will arrive at '
                    : 'To finish verifying your existing account, enter the code sent to '}
                <strong>{email}</strong>. Codes expire in 10 minutes.
              </>
            ) : reset ? (
              'Enter the verified email on your account to request a six-digit reset code.'
            ) : signup ? (
              firstStep ? (
                'Verify your email, then choose a password to set up your private workspace.'
              ) : (
                'Create a private project and start monitoring your application.'
              )
            ) : (
              'Sign in to your FaultLens workspace.'
            )}
          </p>
          {notice && (
            <div className="authNotice" role="status">
              {notice}
            </div>
          )}
          <div hidden={checking}>
            <label className="field">
              Email address
              <div>
                <Mail />
                <input
                  type="email"
                  name="email"
                  autoComplete="username"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  readOnly={busy || checking}
                  required
                  maxLength={254}
                />
              </div>
            </label>
            {signup && access.registrationCodeRequired && (
              <label className="field">
                Registration code
                <div>
                  <ShieldCheck />
                  <input
                    type="password"
                    name="code"
                    placeholder="Ask your administrator for a code"
                    autoComplete="off"
                    readOnly={busy || checking}
                    required
                    maxLength={64}
                  />
                </div>
              </label>
            )}
          </div>
          {checking && (
            <label className="field">
              {reset ? 'Reset code' : 'Verification code'}
              <div>
                <ShieldCheck />
                <input
                  ref={otp}
                  name="otp"
                  type="text"
                  autoFocus
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="000000"
                  required
                  readOnly={busy}
                />
              </div>
            </label>
          )}
          {!firstStep && (
            <div hidden={checking && login}>
              <label className="field">
                {reset ? 'New password' : 'Password'}
                <div>
                  <LockKeyhole />
                  <input
                    ref={passwordField}
                    name="password"
                    type={visible ? 'text' : 'password'}
                    autoComplete={login ? 'current-password' : 'new-password'}
                    minLength={12}
                    maxLength={256}
                    required
                    readOnly={busy || (checking && login)}
                    placeholder={login ? 'Enter your password' : 'At least 12 characters'}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    onClick={() => show(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </label>
              {!login && (
                <small>
                  Use a unique password of 12 to 256 characters.
                  {!access.emailVerification && ' Password reset is unavailable on this server.'}
                </small>
              )}
              {login && access.emailVerification && (
                <button
                  type="button"
                  className="link forgot"
                  disabled={busy}
                  onClick={() => switchMode('reset')}
                >
                  Forgot password?
                </button>
              )}
            </div>
          )}
          {error && (
            <p className="bad" role="alert">
              {error}
            </p>
          )}
          <button className="primary wide" disabled={busy}>
            {busy
              ? 'Please wait…'
              : firstStep
                ? reset
                  ? 'Send reset code'
                  : 'Send verification code'
                : reset
                  ? 'Reset password'
                  : signup
                    ? 'Create account'
                    : checking
                      ? 'Verify and sign in'
                      : 'Sign in'}
            <ArrowRight />
          </button>
          {checking && (
            <div className="alternate">
              <button
                type="button"
                disabled={busy || remaining > 0}
                className="link"
                onClick={(e) => void submit(e.currentTarget.form!, true)}
              >
                {remaining ? 'Resend code in ' + remaining + 's' : 'Resend code'}
              </button>
              {!login && (
                <>
                  {' · '}
                  <button
                    type="button"
                    className="link"
                    disabled={busy}
                    onClick={() => switchMode(mode)}
                  >
                    Change email
                  </button>
                </>
              )}
            </div>
          )}
          <div className="alternate">
            {!reset && !checking && (signup ? 'Already registered? ' : 'New to FaultLens? ')}
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => switchMode(login && !checking ? 'signup' : 'login')}
            >
              {checking || reset ? 'Back to sign in' : signup ? 'Sign in' : 'Create account'}
            </button>
          </div>
          <div className="alternate">
            <a className="link" href="/docs">
              Read the documentation
            </a>
          </div>
        </form>
      </section>
    </div>
  )
}

export function SessionGate({ children }: { children: (a: Account) => ReactNode }) {
  const [deleted, setDeleted] = useState(false)
  const [session, set] = useState<Session>(),
    [error, fail] = useState('')
  const generation = useRef(0)
  const install = useCallback((state: Session) => {
    generation.current++
    if (state.user) setDeleted(false)
    set((previous) => ({
      registrationCodeRequired: previous?.registrationCodeRequired,
      emailVerification: previous?.emailVerification,
      ...state,
    }))
    fail('')
  }, [])
  const refresh = useCallback(async () => {
    const n = ++generation.current
    const state = await api<Session>('workspace')
    if (n === generation.current) install(state)
  }, [install])
  const logout = async () => {
    await api('logout', {})
    install({ user: null, projects: [] })
    history.replaceState(null, '', '/app')
  }
  const deleteAccount = async (confirmEmail: string, password: string) => {
    await api('account/delete', { confirmEmail, password })
    history.replaceState(null, '', '/app')
    install({ user: null, projects: [] })
    setDeleted(true)
  }
  const owner = session?.user?.id
  useEffect(() => {
    if (owner) return () => sessionStorage.removeItem('project-' + owner)
  }, [owner])
  useEffect(() => {
    const check = () => refresh().catch(() => fail('Could not reach the FaultLens server.'))
    const clear = () => install({ user: null, projects: [] })
    check()
    const timer = setInterval(check, 8000)
    window.addEventListener('focus', check)
    window.addEventListener('signedout', clear)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('signedout', clear)
    }
  }, [refresh, install])
  const expires = session?.user?.expires
  useEffect(() => {
    if (!expires) return
    const timer = setTimeout(
      () => install({ user: null, projects: [] }),
      Math.max(0, expires - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [expires, install])
  if (!session)
    return (
      <div className="loading">
        <img src="/logo.svg" width="45" />
        {error || 'Opening FaultLens…'}
      </div>
    )
  if (!session.user) return <Login signedIn={install} access={session} deleted={deleted} />
  return children({
    user: session.user,
    projects: session.projects,
    refresh,
    logout,
    deleteAccount,
    updated: session.updated || Date.now(),
  })
}
