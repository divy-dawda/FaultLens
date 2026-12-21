import { useRef, useEffect, useState } from 'react'
import {
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  BookOpen,
  Menu,
  X,
  Search,
  Radar,
  Play,
  Network,
  ChartNoAxesCombined,
  History,
  Copy,
  Check,
  Info,
  ChevronDown,
} from 'lucide-react'
import { Demo } from './Demo'
import { guides, anchor, href } from './guides'

const base = import.meta.env.BASE_URL
const repository = 'https://github.com/divy-dawda/FaultLens'
const pages = import.meta.env.MODE === 'pages'
const workspace = pages ? import.meta.env.VITE_WORKSPACE_URL || '' : ''
const standalone = pages && !workspace
function Link({ href, ...props }: React.ComponentProps<'a'> & { href: string }) {
  if (pages && href.startsWith('/')) {
    if (href.startsWith('/app')) {
      if (workspace) href = workspace + href
      else href = href === '/app' ? repository : base + 'docs/installation/'
    } else {
      const [path, hash] = href.split('#')
      href = base + path.slice(1) + (path === '/' ? '' : '/') + (hash ? '#' + hash : '')
    }
  }
  return <a {...props} href={href} />
}

export const routes = ['/', ...guides.map(href)]
export function meta(path: string) {
  const guide = guides.find((g) => href(g) === path)
  return guide
    ? { title: guide.title + ' · FaultLens Docs', description: guide.intro }
    : {
        title: 'FaultLens · Distributed system debugging',
        description:
          'Trace failures across services, find probable root causes and replay incidents with FaultLens, a self-hosted debugger for OpenTelemetry traces.',
      }
}

function Brand() {
  return (
    <Link className="brand" href="/">
      <img src={base + 'logo.svg'} width="34" height="34" alt="" />
      FaultLens
    </Link>
  )
}
function Header({ docs }: { docs: boolean }) {
  const [open, toggle] = useState(false)
  return (
    <header>
      <div className="wrap top">
        <Brand />
        <nav aria-label="Main" className={open ? 'expanded' : ''} onClick={() => toggle(false)}>
          <Link href="/#features">Features</Link>
          <Link href="/#how-it-works">How it works</Link>
          <Link className={docs ? 'selected' : ''} href="/docs">
            Documentation
          </Link>
          <Link className="mobileSign" href="/app">
            {standalone ? 'GitHub' : 'Sign in'}
          </Link>
        </nav>
        <div className="navEnd">
          <Link href="/app">{standalone ? 'GitHub' : 'Sign in'}</Link>
          <Link className="btn" href="/app?signup=1">
            Get started <ArrowRight />
          </Link>
          <button aria-label="Toggle navigation" aria-expanded={open} onClick={() => toggle(!open)}>
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  )
}

function Code({ value, label }: { value: string; label?: string }) {
  const [status, set] = useState('Copy')
  useEffect(() => {
    if (status !== 'Copy') {
      const id = setTimeout(() => set('Copy'), 2400)
      return () => clearTimeout(id)
    }
  }, [status])
  return (
    <div className="sample">
      <div>
        {label}
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              set('Copied')
            } catch {
              set('Select text to copy')
            }
          }}
        >
          {status === 'Copied' ? <Check /> : <Copy />}
          <span aria-live="polite">{status}</span>
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{value}</code>
      </pre>
    </div>
  )
}

const features = [
  {
    icon: Network,
    title: 'Map dependencies',
    body: 'See which services called each other and how long each hop took. Open a trace to inspect individual spans.',
    link: 'tracing',
  },
  {
    icon: ChartNoAxesCombined,
    title: 'Spot unusual latency',
    body: 'Compare requests with the usual timing for each operation. See which service likely caused a slowdown.',
    link: 'detection',
  },
  {
    icon: History,
    title: 'Replay incidents',
    body: 'Step through a failure from the first error to recovery and share the evidence in an incident report.',
    link: 'replay',
  },
]
function Landing() {
  return (
    <main>
      <div className="hero">
        <svg className="signals" viewBox="0 0 1440 550" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <g id="wave">
              {Array.from({ length: 32 }, (_, i) => (
                <path
                  key={i}
                  d={
                    'M -10 ' +
                    (55 + i * 10) +
                    ' C 130 ' +
                    (300 + i * 6) +
                    ' 195 ' +
                    (110 + i * 9) +
                    ' 340 ' +
                    (315 + i * 5) +
                    ' S 500 440 555 520'
                  }
                />
              ))}
            </g>
          </defs>
          <use href="#wave" />
          <use href="#wave" transform="translate(1440 0) scale(-1 1)" />
        </svg>
        <div className="wrap">
          <div className="intro">
            <Link className="kicker" href="/docs/opentelemetry">
              <Radar />
              Built for OpenTelemetry
            </Link>
            <h1>
              Trace failures to their <em>source.</em>
            </h1>
            <p>
              FaultLens maps your services, detects anomalies, and replays incidents so you can find the
              root cause faster.
            </p>
            <div className="actions">
              <Link className="btn" href="/app?signup=1">
                Get started <ArrowRight />
              </Link>
              <Link className="btn secondary" href="#demo">
                <Play />
                Explore demo
              </Link>
            </div>
          </div>
          <Demo />
        </div>
      </div>
      <section id="features" className="wrap features">
        <div className="eyebrow">Features</div>
        <h2>Follow a request across your stack.</h2>
        <div className="tiles">
          {features.map(({ icon: Icon, title, body, link }) => (
            <Link key={link} href={'/docs/' + link}>
              <Icon />
              <h3>
                {title} <ArrowUpRight />
              </h3>
              <p>{body}</p>
            </Link>
          ))}
        </div>
      </section>
      <section id="how-it-works">
        <div className="wrap how">
          <div>
            <div className="eyebrow">How it works</div>
            <h2>From your first trace to a diagnosis.</h2>
            <ol>
              <li>
                <b>Create a project.</b> Save its ingestion key.
              </li>
              <li>
                <b>Connect OpenTelemetry.</b> Export traces over HTTP using protobuf or JSON.
              </li>
              <li>
                <b>Investigate a request.</b> Follow its path through the service map and inspect slow
                spans.
              </li>
            </ol>
            <Link href="/docs/opentelemetry" className="inline">
              <BookOpen />
              Read the integration guide <ArrowRight />
            </Link>
          </div>
          <Code
            label="Exporter configuration"
            value={guides.find((g) => g.slug === 'opentelemetry')!.sections[0].code!}
          />
        </div>
      </section>
      <section className="wrap cta">
        <h2>Run FaultLens on your own infrastructure.</h2>
        <Link className="btn" href="/docs/deployment">
          Deployment guide <ArrowRight />
        </Link>
      </section>
    </main>
  )
}

function Documentation({ path }: { path: string }) {
  const index = guides.findIndex((g) => href(g) === path)
  const current = guides[index]
  const [search, set] = useState(''),
    [show, expand] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        expand(true)
        field.current?.focus()
      }
      if (e.key === 'Escape') {
        set('')
        expand(false)
        field.current?.blur()
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [])
  const query = search.trim().toLowerCase()
  const results = guides.flatMap((g) => {
    if ((g.title + ' ' + g.intro).toLowerCase().includes(query)) return [{ url: href(g), name: g.title }]
    const hit = g.sections.find((s) =>
      [s.title, s.text, s.code, s.note].join(' ').toLowerCase().includes(query),
    )
    return hit ? [{ url: href(g) + '#' + anchor(hit.title), name: g.title + ' · ' + hit.title }] : []
  })
  if (!current)
    return (
      <main className="wrap features">
        <h1>Guide unavailable</h1>
        <Link href="/docs">Return to the quickstart</Link>
      </main>
    )
  return (
    <main className="docs wrap">
      <aside>
        <label className="search">
          <Search />
          <input
            type="search"
            placeholder="Search docs"
            aria-label="Search docs"
            value={search}
            ref={field}
            onChange={(e) => {
              set(e.target.value)
              expand(true)
            }}
          />
          {!search && <kbd>Ctrl K</kbd>}
        </label>
        <button className="guideToggle" aria-expanded={show} onClick={() => expand(!show)}>
          <BookOpen />
          Browse guides
          <ChevronDown />
        </button>
        <nav
          className={show ? 'expanded' : ''}
          aria-label="Guides"
          onClick={() => {
            set('')
            expand(false)
          }}
        >
          {query ? (
            <>
              <h4>{results.length ? 'Search results' : 'No guides found'}</h4>
              {results.map((r) => (
                <Link key={r.url} href={r.url}>
                  {r.name}
                </Link>
              ))}
            </>
          ) : (
            Array.from(new Set(guides.map((g) => g.group))).map((group) => (
              <div key={group}>
                <h4>{group}</h4>
                {guides
                  .filter((g) => g.group === group)
                  .map((g) => (
                    <Link href={href(g)} key={g.slug} aria-current={current === g ? 'page' : undefined}>
                      {g.title}
                    </Link>
                  ))}
              </div>
            ))
          )}
        </nav>
      </aside>
      <article>
        <div className="eyebrow">{current.group}</div>
        <h1>{current.title}</h1>
        <p>{current.intro}</p>
        {index === 0 && (
          <div className="actions">
            <Link href="/#demo" className="btn">
              <Play />
              Explore demo
            </Link>
            <Link className="btn secondary" href="/app?signup=1">
              {standalone ? 'Install FaultLens' : 'Create account'}
            </Link>
          </div>
        )}
        {current.sections.map((s) => (
          <section key={s.title} id={anchor(s.title)}>
            <h2>
              <Link href={'#' + anchor(s.title)}>{s.title}</Link>
            </h2>
            <p>{s.text}</p>
            {s.link && (
              <Link className="inline" href={s.link[1]}>
                {s.link[0]} <ArrowRight />
              </Link>
            )}
            {s.code && <Code value={s.code} label={s.language} />}
            {s.note && (
              <div className="note">
                <Info />
                {s.note}
              </div>
            )}
          </section>
        ))}
        <div className="paging">
          {index > 0 && (
            <Link href={href(guides[index - 1])}>
              <ArrowLeft />
              {guides[index - 1].title}
            </Link>
          )}
          {index < guides.length - 1 && (
            <Link href={href(guides[index + 1])}>
              {guides[index + 1].title}
              <ArrowRight />
            </Link>
          )}
        </div>
      </article>
      <nav className="contents" aria-label="On this page">
        <h4>On this page</h4>
        {current.sections.map((s) => (
          <Link key={s.title} href={'#' + anchor(s.title)}>
            {s.title}
          </Link>
        ))}
      </nav>
    </main>
  )
}
export function Site({ path }: { path: string }) {
  return (
    <>
      <Header docs={path !== '/'} />
      {path === '/' ? <Landing /> : <Documentation path={path} />}
      <footer>
        <div className="wrap">
          <Brand />
          <Link href="/docs">Documentation</Link>
          <Link href="/docs/installation">Installation</Link>
          <Link href="/docs/troubleshooting">Troubleshooting</Link>
          {!standalone && <Link href={repository}>GitHub</Link>}
          <Link href="/app">{standalone ? 'GitHub' : 'Sign in'}</Link>
        </div>
      </footer>
    </>
  )
}
