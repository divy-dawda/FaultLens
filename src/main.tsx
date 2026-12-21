import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SessionGate, type Account } from './Account'
import { ProjectList, CreateProject, Connection } from './Projects'
import { createRoot } from 'react-dom/client'
import {
  Folders,
  LogOut,
  Trash2,
  LockKeyhole,
  Mail,
  Plus,
  LayoutDashboard,
  Workflow,
  ChartNoAxesGantt,
  ScrollText,
  TriangleAlert,
  FlaskConical,
  FileText,
  BookOpen,
  PanelLeft,
  Layers,
  ChevronDown,
  Clock3,
  Pause,
  Play,
  Bell,
  Settings2,
  ArrowRight,
  Download,
  X,
  Search,
  RotateCcw,
  CreditCard,
  Database,
  Server,
  CheckCircle2,
  Plug,
  Activity,
  Radio,
  Network,
} from 'lucide-react'
import {
  type Incident,
  type Trace,
  type Service,
  latency,
  time,
  useFeed,
  download,
  serviceType,
  dependencyFailed,
} from './model'
import { Metrics, TraceTable, MapPanel, AlertPanel } from './Overview'
import '@fontsource-variable/inter'
import './style.css'
import { Detection, Replay } from './Replay'
import { Analysis } from './Analysis'
import { Repositories } from './Source'
import { Dependencies } from './Dependencies'
import { AlertSettings } from './AlertSettings'

const pages = [
  'Overview',
  'Service map',
  'Traces',
  'Logs',
  'Incidents',
  'Fault lab',
  'Reports',
  'Projects',
  'Dependencies',
]
const icons = [
  LayoutDashboard,
  Workflow,
  ChartNoAxesGantt,
  ScrollText,
  TriangleAlert,
  FlaskConical,
  FileText,
  Folders,
  Network,
]
const scenarios = [
  {
    id: 'payment',
    title: 'Payment outage',
    text: 'Payments returns HTTP 503 on every checkout.',
    icon: CreditCard,
  },
  {
    id: 'cache',
    title: 'Slow cache',
    text: 'Redis adds at least 720 ms to product requests.',
    icon: Server,
  },
  {
    id: 'drift',
    title: 'Subtle cache slowdown',
    text: 'Redis takes 235–355 ms. Uses the learned latency baseline.',
    icon: Activity,
  },
  {
    id: 'database',
    title: 'Database timeout',
    text: 'PostgreSQL times out on user lookups.',
    icon: Database,
  },
]
function current() {
  const route = location.hash.split('?')[0]
  const i = pages.findIndex((p) => route === '#' + p.toLowerCase().replace(' ', '-'))
  return i < 0 ? 0 : i
}
function Dialog({
  title,
  children,
  close,
  busy = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(e) => (busy ? e.preventDefault() : close())}
      onClick={(e) => {
        if (!busy && e.target === ref.current) close()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" disabled={busy} onClick={close}>
            <X size={19} />
          </button>
        </header>
        <section className="dialogBody">{children}</section>
      </div>
    </dialog>
  )
}
function AccountDeletion({
  account,
  cancel,
  busy,
  setBusy,
}: {
  account: Account
  cancel: () => void
  busy: boolean
  setBusy: (value: boolean) => void
}) {
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const count = account.projects.length
  return (
    <form
      className="deleteAccount"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        const password = String(new FormData(e.currentTarget).get('password') || '')
        setBusy(true)
        setError('')
        try {
          await account.deleteAccount(email, password)
        } catch (err) {
          setError((err as Error).message)
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="deleteWarning">
        <TriangleAlert size={20} aria-hidden="true" />
        <div>
          <strong>This cannot be undone.</strong>
          <p>
            {count === 0
              ? 'You have no private projects. Your account and sign-in details will be deleted.'
              : `Your account and ${count} private ${count === 1 ? 'project' : 'projects'} will be deleted, including all ingestion keys, traces, incidents and replay history.`}{' '}
            You will be signed out on all devices.
          </p>
        </div>
      </div>
      <p>
        Shared demo data stays available. Existing backups, exported files and email delivery logs may
        retain copies.
      </p>
      <label className="field">
        Type <strong>{account.user.email}</strong> to confirm
        <div>
          <Mail />
          <input
            type="email"
            name="confirmEmail"
            autoComplete="off"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Your account email"
            readOnly={busy}
          />
        </div>
      </label>
      <label className="field">
        Current password
        <div>
          <LockKeyhole />
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            minLength={12}
            maxLength={256}
            placeholder="Enter your password"
            readOnly={busy}
          />
        </div>
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="deleteActions">
        <button type="button" className="outline" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          type="submit"
          className="primary deleteConfirm"
          disabled={busy || email.trim().toLowerCase() !== account.user.email}
        >
          <Trash2 />
          {busy ? 'Deleting…' : 'Permanently delete account'}
        </button>
      </div>
    </form>
  )
}
function Waterfall({ t }: { t: Trace }) {
  return (
    <>
      <div className="between">
        <h3>{t.root.name}</h3>
        <span className={'tag ' + (t.root.error ? 'red' : 'green')}>{latency(t.root.ms)}</span>
      </div>
      <code>{t.id}</code>
      <p>
        {time(t.root.start)} · {t.spans.length} spans {t.seed ? ' · Sample history' : ''}
      </p>
      {[...t.spans]
        .sort((a, b) => a.start - b.start)
        .map((s) => (
          <section className="span" key={s.id}>
            <div className="between">
              <b>{s.service}</b>
              <small>{latency(s.ms)}</small>
            </div>
            <div className="track">
              <b
                style={{
                  marginLeft: Math.max(0, (100 * (s.start - t.root.start)) / t.root.ms) + '%',
                  width: (100 * s.ms) / t.root.ms + '%',
                  background: s.error ? '#e95c64' : '#0ba798',
                }}
              />
            </div>
            <small className={s.error ? 'bad' : ''}>
              {s.name} · {s.message || (s.error ? 'Error' : 'OK')}
            </small>
          </section>
        ))}
    </>
  )
}
function App({ account }: { account: Account }) {
  const [deleting, setDeleting] = useState(false)
  const [page, setPage] = useState(current)
  const [source, setSource] = useState(
    () => sessionStorage.getItem('project-' + account.user.id) || 'demo',
  )
  const project = account.projects.find((p) => p.id === source)
  const demo = !project
  const [manage, setManage] = useState('')
  const connection = account.projects.find((p) => p.id === manage)
  const [issued, setIssued] = useState<{ token: string; keyId: string }>()
  const [minutes, setMinutes] = useState(15),
    [paused, pause] = useState(false)
  const { data: d, live } = useFeed(project?.id || 'demo', minutes, paused, account.user.id)
  const [collapsed, collapse] = useState(false),
    [mobile, showNav] = useState(false)
  const [modal, setModal] = useState(''),
    [selected, select] = useState<Incident>(),
    [trace, setTrace] = useState<Trace>()
  const [selectedService, setService] = useState<Service>(),
    [query, search] = useState(''),
    [filter, setFilter] = useState('All')
  const [notice, notify] = useState('')
  const [repoService, setRepoService] = useState('')
  const [target, setTarget] = useState('')
  // Preserve notification links through sign-in. Only select an owned project.
  useEffect(() => {
    function follow() {
      setTarget('')
      if (!location.hash.startsWith('#incidents?')) return
      const params = new URLSearchParams(location.hash.split('?')[1])
      const match = account.projects.find((p) => p.id === params.get('project'))
      if (!match) {
        notify('This project is unavailable to the signed-in account.')
        location.hash = 'projects'
        return
      }
      sessionStorage.setItem('project-' + account.user.id, match.id)
      setSource(match.id)
      pause(false)
      setTarget(params.get('incident') || '')
      history.replaceState(null, '', '/app#incidents')
    }
    follow()
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [account.projects, account.user.id])
  useEffect(() => {
    if (!target || !d) return
    const found = d.incidents.find((i) => i.id === target)
    if (found) incident(found)
    else notify('This incident is no longer available.')
    setTarget('')
  }, [target, d])
  const pendingSearch = useRef('')
  useEffect(() => {
    if (modal !== 'Connect project') setIssued(undefined)
  }, [modal])
  function connect(id: string) {
    setManage(id)
    setModal('Connect project')
  }
  useEffect(() => {
    const change = () => {
      setPage(current())
      setModal('')
      search(pendingSearch.current)
      pendingSearch.current = ''
      setFilter('All')
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    document.title = (page === 0 ? 'System overview' : pages[page]) + ' · FaultLens'
  }, [page])
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => notify(''), 4000)
      return () => clearTimeout(id)
    }
  }, [notice])
  function go(index: number) {
    location.hash = pages[index].toLowerCase().replace(' ', '-')
    showNav(false)
    setModal('')
  }
  function switchSource(v: string) {
    sessionStorage.setItem('project-' + account.user.id, v)
    setSource(v)
    pause(false)
    go(0)
  }
  function inspect(t: Trace) {
    setTrace(t)
    setModal('Trace details')
  }
  function incident(i: Incident) {
    select(i)
    setModal('Incident investigation')
  }
  function replay(i: Incident) {
    select(i)
    setModal('Incident replay')
  }
  function details(s: Service) {
    setService(s)
    setModal('Service details')
  }
  async function apply(fault: string) {
    try {
      const result = await fetch('/api/fault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fault }),
      })
      if (!result.ok) throw Error()
      pause(false)
      go(0)
      notify(
        fault === 'none'
          ? 'Fault removed. Checking for recovery…'
          : 'Fault injected. Watching incoming traces…',
      )
    } catch {
      notify('Could not change the fault. Check the server connection.')
    }
  }
  if (!d)
    return (
      <div className="loading">
        <img src="/logo.svg" width="44" />
        Connecting to FaultLens…
      </div>
    )
  const active = d.incidents.filter((i) => !i.end)
  const service = d.services.find((s) => s.name === selectedService?.name) ?? selectedService
  const cacheReady = d.baselines.some(
    (b) => b.service === 'Redis' && b.operation === 'GET catalog' && b.median !== null,
  )
  const item = d.incidents.find((i) => i.id === selected?.id) || selected
  const match = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase())
  const traces = d.traces.filter(
    (t) =>
      (filter === 'All' ||
        (filter === 'Dependency errors'
          ? dependencyFailed(t)
          : filter === 'Errors'
            ? t.root.error
            : !t.root.error && !dependencyFailed(t))) &&
      match([t.id, ...t.spans.map((s) => s.name + ' ' + s.service)].join(' ')),
  )
  const setup = (
    <>
      <h3>{project ? project.name : 'Connect your application'}</h3>
      <p>
        {project
          ? 'Send a trace to this project using its ingestion key. No services appeared in this time window.'
          : 'Create a private project and use the connection guide to configure OpenTelemetry and send a test trace.'}
      </p>
      <button className="primary" onClick={() => (project ? connect(project.id) : go(7))}>
        <Plug />
        {project ? 'Connection guide' : 'View projects'}
      </button>
      <hr />
      <h3>Explore the demo</h3>
      <p>
        Seven local HTTP services simulate a store. The first launch includes a payment outage and 30
        minutes of synthetic history. Restarting restores the last scenario. Redis and PostgreSQL are
        simulated.
      </p>
      <p>
        FaultLens learns latency per operation after 20 healthy samples. During warm-up it flags repeated
        delays of 400 ms or more. It also detects repeated errors and error rate spikes. Three healthy
        requests to the same operation mark an incident resolved. Replay recorded events from Incidents.
        Metric changes compare against the preceding time window.
      </p>
      <button className="outline" onClick={() => switchSource('demo')}>
        Open demo store
      </button>
      <p>
        <a href="/docs" className="link" target="_blank" rel="noreferrer">
          Read the documentation
        </a>
      </p>
    </>
  )
  const lab = (
    <div className="lab">
      <p>
        Choose one scenario for the demo store. Applying a new fault replaces the current one. Your own
        services are unaffected.
      </p>
      {scenarios.map((s) => (
        <div key={s.id} className="scenario">
          <s.icon />
          <div>
            <b>{s.title}</b>
            <small>{s.text}</small>
          </div>
          {d.fault === s.id ? (
            <span className="tag red">Running</span>
          ) : s.id === 'drift' && !cacheReady ? (
            <span className="tag yellow">Learning</span>
          ) : (
            <button className="outline" onClick={() => apply(s.id)}>
              Inject
            </button>
          )}
        </div>
      ))}
      <button className="primary wide" disabled={d.fault === 'none'} onClick={() => apply('none')}>
        <RotateCcw />
        Restore system
      </button>
    </div>
  )
  const filters = (
    <div className="filters">
      <label>
        <Search size={17} />
        <input
          aria-label="Search traces"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Search by trace ID, operation or service"
        />
      </label>
      <select aria-label="Filter requests" value={filter} onChange={(e) => setFilter(e.target.value)}>
        {['All', 'Errors', 'Dependency errors', 'Successful'].map((f) => (
          <option key={f}>{f}</option>
        ))}
      </select>
      <small>Latest {d.traces.length} requests</small>
    </div>
  )
  return (
    <div className={'layout' + (collapsed ? ' collapsed' : '') + (mobile ? ' mobile' : '')}>
      {mobile && (
        <button className="scrim" aria-label="Close navigation" onClick={() => showNav(false)} />
      )}
      <aside>
        <button className="brand" onClick={() => go(0)}>
          <img src="/logo.svg" alt="" />
          FaultLens
        </button>
        <nav>
          <button title="Projects" aria-current={page === 7 ? 'page' : undefined} onClick={() => go(7)}>
            <Folders />
            <span>Projects</span>
          </button>
          {[0, 1, 8, 2, 3, 4, 5, 6].map((i) => {
            const p = pages[i]
            const Icon = icons[i]
            return (
              <div key={p}>
                {(i === 0 || i === 5) && (
                  <div className="sectionLabel">{i === 0 ? 'Monitoring' : 'Tools'}</div>
                )}
                <button title={p} aria-current={i === page ? 'page' : undefined} onClick={() => go(i)}>
                  <Icon />
                  <span>{p}</span>
                  {page !== 7 && i === 4 && !!active.length && <b>{active.length}</b>}
                </button>
              </div>
            )
          })}
        </nav>
        <nav className="bottom">
          <button title="Getting started" onClick={() => setModal('Getting started')}>
            <BookOpen />
            <span>Getting started</span>
          </button>
          <button title="Settings" onClick={() => setModal('Settings')}>
            <Settings2 />
            <span>Settings</span>
          </button>
        </nav>
        <button
          className="profile"
          title={'Account · ' + account.user.email}
          onClick={() => setModal('Account')}
        >
          <div>{account.user.email.slice(0, 2).toUpperCase()}</div>
          <span>
            {account.user.email}
            <small>My account</small>
          </span>
        </button>
      </aside>
      <div className="workspace">
        <div className="topbar">
          <button
            className="icon"
            aria-label="Toggle sidebar"
            onClick={() =>
              matchMedia('(max-width: 800px)').matches ? showNav(!mobile) : collapse(!collapsed)
            }
          >
            <PanelLeft size={18} />
          </button>
          <div className="divider" />
          <label className="select source">
            <Layers />
            <span>{page === 7 ? 'All projects' : project?.name || 'Demo store'}</span>
            <ChevronDown />
            <select
              aria-label="Project"
              value={page === 7 ? 'all' : project?.id || 'demo'}
              onChange={(e) => (e.target.value === 'all' ? go(7) : switchSource(e.target.value))}
            >
              <option value="all">All projects</option>
              {account.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="demo">Demo store</option>
            </select>
          </label>
          <div className="grow" />
          {page === 7 ? (
            <button
              className="link"
              onClick={() => account.refresh().catch(() => notify('Could not refresh projects.'))}
            >
              <RotateCcw />
              Refresh
            </button>
          ) : (
            <>
              <button
                className={'live ' + (paused || !live ? 'off' : '')}
                onClick={() => pause(!paused)}
                title={paused ? 'Resume updates' : 'Pause updates'}
              >
                <i />
                {paused ? 'Paused' : live ? 'Live' : 'Reconnecting'}
                {paused ? <Play /> : <Pause />}
              </button>
              <div className="divider" />
              <button className="icon bell" aria-label="View incidents" onClick={() => go(4)}>
                <Bell size={19} />
                {!!active.length && <i />}
              </button>
            </>
          )}
        </div>
        <main>
          <div className="heading">
            <h1>{page === 0 ? 'System overview' : pages[page]}</h1>
            <div className="controls">
              {(page < 4 || page === 8) && (
                <label className="select range">
                  <Clock3 />
                  Last {minutes} min{minutes === 1 ? 'ute' : 'utes'}
                  <ChevronDown />
                  <select
                    value={minutes}
                    aria-label="Time window"
                    onChange={(e) => {
                      setMinutes(+e.target.value)
                      pause(false)
                    }}
                  >
                    {[1, 5, 15].map((m) => (
                      <option value={m} key={m}>
                        Last {m} min{m === 1 ? 'ute' : 'utes'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {page === 7 ? (
                <button className="primary" onClick={() => setModal('New project')}>
                  <Plus />
                  New project
                </button>
              ) : (
                page !== 5 &&
                (demo ? (
                  <button className="primary" onClick={() => setModal('Inject fault')}>
                    <FlaskConical />
                    Inject fault
                  </button>
                ) : page === 4 ? (
                  <button className="primary" onClick={() => setModal('Alert settings')}>
                    <Bell /> Alert settings
                  </button>
                ) : (
                  <button className="primary" onClick={() => connect(project.id)}>
                    <Plug />
                    Connect app
                  </button>
                ))
              )}
            </div>
          </div>
          {page === 7 ? (
            <ProjectList
              projects={account.projects}
              select={switchSource}
              manage={(p) => connect(p.id)}
              create={() => setModal('New project')}
            />
          ) : !demo && !d.services.length && page < 4 ? (
            <article className="card content">{setup}</article>
          ) : (
            <>
              {page === 0 && (
                <>
                  <Metrics data={d} />
                  <div className="middle">
                    <MapPanel data={d} select={details} expand={() => go(1)} />
                    <AlertPanel data={d} open={incident} all={() => go(4)} />
                  </div>
                  <TraceTable traces={d.traces.slice(0, 6)} open={inspect} all={() => go(2)} />
                </>
              )}
              {page === 1 && (
                <>
                  <MapPanel data={d} select={details} />
                  <div className="serviceGrid">
                    {d.services.map((s) => (
                      <button className="card" key={s.name} onClick={() => details(s)}>
                        <i className={s.state} />
                        <span>
                          {s.name}
                          {s.type && (
                            <small className="dependencyMeta">
                              {serviceType(s)} · {s.count} calls · {s.errors} failed
                            </small>
                          )}
                        </span>
                        <small>{latency(s.ms)} P95</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {page === 8 && (
                <Dependencies
                  key={source}
                  data={d}
                  select={details}
                  incident={incident}
                  connect={() => (demo ? go(0) : connect(project!.id))}
                />
              )}
              {page === 2 && (
                <>
                  {filters}
                  <TraceTable traces={traces} open={inspect} />
                </>
              )}
              {page === 3 && (
                <>
                  {filters}
                  <article className="card table">
                    <header>
                      <h2>Span activity</h2>
                      <small>Derived from request traces</small>
                    </header>
                    {traces.flatMap((t) =>
                      t.spans.map((s) => (
                        <button className="log" key={t.id + s.id} onClick={() => inspect(t)}>
                          <small>{time(s.start)}</small>
                          <b className={s.error ? 'bad' : 'good'}>{s.error ? 'ERROR' : 'INFO'}</b>
                          <b>{s.service}</b>
                          <span>{s.message || s.name}</span>
                          <small>{latency(s.ms)}</small>
                        </button>
                      )),
                    )}
                    {!traces.length && <div className="empty">No matching events</div>}
                  </article>
                </>
              )}
              {(page === 4 || page === 6) && (
                <article className="card table">
                  <header>
                    <h2>{page === 4 ? 'Incident history' : 'Incident reports'}</h2>
                    <small>{d.incidents.length} total</small>
                  </header>
                  {d.incidents.map((i) => (
                    <div className="report" key={i.id}>
                      <span className={'tag ' + (i.end ? 'green' : i.critical ? 'red' : 'yellow')}>
                        {i.end ? 'Resolved' : i.critical ? 'Critical' : 'Warning'}
                      </span>
                      <button onClick={() => incident(i)}>
                        {i.title}
                        <small>
                          {i.id} · {new Date(i.start).toLocaleDateString()} · {time(i.start)} · {i.hits}{' '}
                          affected requests
                        </small>
                      </button>
                      {page === 4 && (
                        <button className="link replayLink" onClick={() => replay(i)}>
                          <Play />
                          Replay
                        </button>
                      )}
                      <button
                        className="outline"
                        onClick={() =>
                          page === 6 ? download(i, d.incidents, project?.repositories) : incident(i)
                        }
                      >
                        {page === 6 ? (
                          <>
                            Download <Download />
                          </>
                        ) : (
                          <>
                            Investigate <ArrowRight />
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                  {!d.incidents.length && (
                    <div className="empty">
                      <CheckCircle2 />
                      No incidents recorded yet
                    </div>
                  )}
                </article>
              )}
              {page === 5 && (
                <article className="card content">
                  {demo ? (
                    lab
                  ) : (
                    <>
                      <p>Fault injection is available only for the demo store.</p>
                      <button className="primary" onClick={() => switchSource('demo')}>
                        Open demo store
                      </button>
                    </>
                  )}
                </article>
              )}
            </>
          )}
          <footer>
            <Radio size={14} />
            {page === 7
              ? 'Private projects · 15-minute window'
              : demo
                ? 'Demo store · Shared HTTP traffic'
                : project.name + ' · OTLP traces'}{' '}
            · Updated {time(page === 7 ? account.updated : d.now)}
          </footer>
        </main>
      </div>
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
      {modal && (
        <Dialog title={modal} close={() => setModal('')} busy={deleting} key={modal}>
          {modal === 'Account' && (
            <>
              <h3>{account.user.email}</h3>
              <p>
                Signed in on this installation. Projects are private to your account. The demo store is
                shared.
              </p>
              <p>
                <a className="link" href="/docs" target="_blank" rel="noreferrer">
                  Open documentation
                </a>
              </p>
              <button
                className="outline"
                onClick={() =>
                  account.logout().catch(() => notify('Could not sign out. Retry when connected.'))
                }
              >
                <LogOut />
                Sign out
              </button>
              <div className="deleteSection">
                <button className="outline deleteStart" onClick={() => setModal('Delete account')}>
                  <Trash2 /> Delete account
                </button>
              </div>
            </>
          )}
          {modal === 'Delete account' && (
            <AccountDeletion
              account={account}
              cancel={() => setModal('Account')}
              busy={deleting}
              setBusy={setDeleting}
            />
          )}
          {modal === 'New project' && (
            <CreateProject
              created={(id, key) => {
                setIssued(key)
                connect(id)
                account.refresh().catch(() => notify('Waiting for the project list…'))
              }}
            />
          )}
          {modal === 'Connect project' &&
            (connection ? (
              <Connection
                project={connection}
                key={connection.id}
                initial={issued}
                account={account}
                open={() => switchSource(connection.id)}
              />
            ) : (
              <p>Loading project…</p>
            ))}
          {modal === 'Inject fault' && lab}
          {modal === 'Getting started' && setup}
          {modal === 'GitHub' && project && (
            <Repositories project={project} account={account} service={repoService} />
          )}
          {modal === 'Link repository' && project && item && (
            <>
              <Repositories project={project} account={account} service={repoService} />
              <hr />
              <button className="primary" onClick={() => incident(item)}>
                Back to investigation
              </button>
            </>
          )}
          {modal === 'Alert settings' && project && (
            <AlertSettings key={project.id} project={project} email={account.user.email} />
          )}
          {modal === 'Settings' && (
            <>
              <div className="between">
                <b>{account.user.email}</b>
                <button className="outline" onClick={() => setModal('Account')}>
                  Account
                </button>
              </div>
              <hr />
              {project && page !== 7 && (
                <>
                  <h3>GitHub</h3>
                  <p>
                    Connect source locations in {project.name} to the code deployed at the time of each
                    incident.
                  </p>
                  <button
                    className="outline"
                    onClick={() => {
                      setRepoService('')
                      setModal('GitHub')
                    }}
                  >
                    <Plug />
                    GitHub repositories
                  </button>
                  <hr />
                </>
              )}
              <h3>Incident alerts</h3>
              {project && page !== 7 ? (
                <>
                  <p>Get email, Slack or Discord notifications for {project.name}.</p>
                  <button className="outline" onClick={() => setModal('Alert settings')}>
                    <Bell /> Alert settings
                  </button>
                </>
              ) : (
                <p>Open a private project and choose Incidents to configure alerts.</p>
              )}
              <hr />
              <h3>Data collection</h3>
              <p>
                SQLite stores up to 30 minutes or 60,000 traces per source on disk. Active incidents, the
                latest 60 resolved incidents and their replay timelines survive restarts.
              </p>
              <button className="outline" onClick={() => setModal('Getting started')}>
                <Plug />
                Connection guide
              </button>
              <hr />
              <h3>Dashboard updates</h3>
              <p>
                Live dashboards refresh once per second. Pause the view to inspect a fixed set of traces.
                Collection continues in the background.
              </p>
              <button
                className="primary"
                onClick={() => {
                  pause(!paused)
                  setModal('')
                }}
              >
                {paused ? 'Resume' : 'Pause'} updates
              </button>
            </>
          )}
          {modal === 'Trace details' && trace && <Waterfall t={trace} />}
          {modal === 'Service details' && service && (
            <>
              <h3>
                <i className={service.state} /> {service.name}
              </h3>
              <p>
                {serviceType(service)} · {service.state} · {latency(service.ms)} P95 ·{' '}
                {service.count.toLocaleString()} {service.type ? 'calls' : 'spans'} in {minutes} min ·{' '}
                {service.errors} failed ({((service.errors / service.count) * 100).toFixed(1)}%)
              </p>
              {service.calls && (
                <>
                  <h4>Dependency operations</h4>
                  {service.calls.operations.map((op) => (
                    <div className="baseline" key={op.name}>
                      <b>{op.name || 'Unnamed operation'}</b>
                      <small>
                        {op.count.toLocaleString()} calls · {op.errors} failed · {latency(op.ms)} P95
                      </small>
                    </div>
                  ))}
                </>
              )}
              <h4>Latency baselines</h4>
              {d.baselines
                .filter((b) => b.service === service.name)
                .map((b) => (
                  <div className="baseline" key={b.operation}>
                    <b>{b.operation}</b>
                    <small>
                      {b.median === null
                        ? 'Learning · ' + b.samples + '/20 healthy requests'
                        : 'Median ' + latency(b.median) + ' · ' + b.samples + ' healthy samples'}{' '}
                      · Threshold {latency(b.limit)}
                    </small>
                  </div>
                ))}
              {!d.baselines.some((b) => b.service === service.name) && (
                <p>Waiting for trace evaluation</p>
              )}
              <h4>Direct dependencies</h4>
              <p>
                {d.links
                  .filter(([a]) => a === service.name)
                  .map(([, b]) => b)
                  .join(', ') || 'None observed'}
              </p>
              <h4>Called by</h4>
              <p>
                {d.links
                  .filter(([, b]) => b === service.name)
                  .map(([a]) => a)
                  .join(', ') || 'No upstream service observed'}
              </p>
              <button
                className="primary"
                onClick={() => {
                  pendingSearch.current = service.name
                  go(2)
                }}
              >
                View traces <ArrowRight />
              </button>
            </>
          )}
          {modal === 'Incident replay' && selected && (
            <Replay item={selected} back={() => incident(item || selected)} />
          )}
          {modal === 'Incident investigation' && item && (
            <>
              <div className="between">
                <h3>{item.title}</h3>
                <span className={'tag ' + (item.end ? 'green' : 'red')}>
                  {item.end ? 'Resolved' : item.id}
                </span>
              </div>
              <p>
                {time(item.start)} – {item.end ? time(item.end) : 'Ongoing'} · {item.hits} affected
                requests
              </p>
              <Analysis
                key={item.id}
                item={item}
                incidents={d.incidents}
                project={project}
                configure={(service) => {
                  setRepoService(service)
                  setModal('Link repository')
                }}
              >
                <div className="reason">
                  <div>
                    <Activity size={16} />
                    Probable root cause
                  </div>
                  <p>{item.detection.evidence?.detail || item.reason}</p>
                </div>
                <Detection item={item} />
                <h4>Request path</h4>
                <p>{item.path.join(' → ')}</p>
                <Waterfall t={item.trace} />
              </Analysis>
              <div className="actions">
                <button className="primary" onClick={() => replay(item)}>
                  <Play />
                  Replay incident
                </button>
                <button
                  className="outline"
                  onClick={() => download(item, d.incidents, project?.repositories)}
                >
                  <Download />
                  Report
                </button>
                {demo && !item.end && d.fault !== 'none' && (
                  <button className="outline" onClick={() => apply('none')}>
                    <RotateCcw />
                    Restore system
                  </button>
                )}
              </div>
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <SessionGate>{(account) => <App key={account.user.id} account={account} />}</SessionGate>,
)
