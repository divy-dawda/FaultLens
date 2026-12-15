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
}
export type Account = {
  updated: number
  user: User
  projects: Project[]
  refresh: () => Promise<void>
  logout: () => Promise<void>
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

function Login({ signedIn, codeRequired }: { signedIn: (s: Session) => void; codeRequired?: boolean }) {
  const [signup, mode] = useState(() => new URLSearchParams(location.search).has('signup')),
    [visible, show] = useState(false)
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('')
  useEffect(() => {
    document.title = (signup ? 'Create account' : 'Sign in') + ' · FaultLens'
  }, [signup])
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
          onSubmit={async (e) => {
            e.preventDefault()
            const details = Object.fromEntries(new FormData(e.currentTarget))
            setBusy(true)
            fail('')
            try {
              const session = await api<Session>(signup ? 'signup' : 'login', details)
              history.replaceState(
                null,
                '',
                '/app' +
                  (signup
                    ? '#projects'
                    : location.hash || (session.projects.length ? '#overview' : '#projects')),
              )
              signedIn(session)
            } catch (err) {
              fail((err as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <a className="wordmark" href="/">
            <img src="/logo.svg" alt="" />
            FaultLens
          </a>
          <h1>{signup ? 'Create your account' : 'Welcome back'}</h1>
          <p>
            {signup
              ? 'Create a private project and start monitoring your application.'
              : 'Sign in to your FaultLens workspace.'}
          </p>
          <label className="field">
            Email address
            <div>
              <Mail />
              <input
                type="email"
                name="email"
                autoComplete="username"
                placeholder="you@company.com"
                required
                maxLength={254}
              />
            </div>
          </label>
          <label className="field">
            Password
            <div>
              <LockKeyhole />
              <input
                key={String(signup)}
                name="password"
                type={visible ? 'text' : 'password'}
                autoComplete={signup ? 'new-password' : 'current-password'}
                minLength={12}
                maxLength={256}
                required
                placeholder={signup ? 'At least 12 characters' : 'Enter your password'}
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
          {signup && (
            <small>
              Use at least 12 characters. Save your password securely. Password reset is unavailable.
            </small>
          )}
          {signup && codeRequired && (
            <label className="field">
              Registration code
              <div>
                <ShieldCheck />
                <input
                  type="password"
                  name="code"
                  placeholder="Ask your administrator for a code"
                  autoComplete="off"
                  required
                  maxLength={64}
                />
              </div>
            </label>
          )}
          {error && (
            <p className="bad" role="alert">
              {error}
            </p>
          )}
          <button className="primary wide" disabled={busy}>
            {busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}
            <ArrowRight />
          </button>
          <div className="alternate">
            {signup ? 'Already registered?' : 'New to FaultLens?'}{' '}
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => {
                mode(!signup)
                history.replaceState(null, '', '/app' + (signup ? '' : '?signup=1') + location.hash)
                fail('')
                show(false)
              }}
            >
              {signup ? 'Sign in' : 'Create account'}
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
  const [session, set] = useState<Session>(),
    [error, fail] = useState('')
  const generation = useRef(0)
  const install = useCallback((state: Session) => {
    generation.current++
    set((previous) => ({ registrationCodeRequired: previous?.registrationCodeRequired, ...state }))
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
  if (!session.user) return <Login signedIn={install} codeRequired={session.registrationCodeRequired} />
  return children({
    user: session.user,
    projects: session.projects,
    refresh,
    logout,
    updated: session.updated || Date.now(),
  })
}
