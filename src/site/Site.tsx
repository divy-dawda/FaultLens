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
    <a className="brand" href="/">
      <img src="/logo.svg" width="34" height="34" alt="" />
      FaultLens
    </a>
  )
}
function Header({ docs }: { docs: boolean }) {
  const [open, toggle] = useState(false)
  return (
    <header>
      <div className="wrap top">
        <Brand />
        <nav aria-label="Main" className={open ? 'expanded' : ''} onClick={() => toggle(false)}>
          <a href="/#features">Features</a>
          <a href="/#how-it-works">How it works</a>
          <a className={docs ? 'selected' : ''} href="/docs">
            Documentation
          </a>
          <a className="mobileSign" href="/app">
            Sign in
          </a>
        </nav>
        <div className="navEnd">
          <a href="/app">Sign in</a>
          <a className="btn" href="/app?signup=1">
            Get started <ArrowRight />
          </a>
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
            <a className="kicker" href="/docs/opentelemetry">
              <Radar />
              Built for OpenTelemetry
            </a>
            <h1>
              Trace failures to their <em>source.</em>
            </h1>
            <p>
              FaultLens maps your services, detects anomalies, and replays incidents so you can find the
              root cause faster.
            </p>
            <div className="actions">
              <a className="btn" href="/app?signup=1">
                Get started <ArrowRight />
              </a>
              <a className="btn secondary" href="#demo">
                <Play />
                Explore demo
              </a>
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
            <a key={link} href={'/docs/' + link}>
              <Icon />
              <h3>
                {title} <ArrowUpRight />
              </h3>
              <p>{body}</p>
            </a>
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
                <b>Connect OpenTelemetry.</b> Configure your service to export traces as HTTP JSON.
              </li>
              <li>
                <b>Investigate a request.</b> Follow its path through the service map and inspect slow
                spans.
              </li>
            </ol>
            <a href="/docs/opentelemetry" className="inline">
              <BookOpen />
              Read the integration guide <ArrowRight />
            </a>
          </div>
          <Code
            label="Exporter configuration"
            value={guides.find((g) => g.slug === 'opentelemetry')!.sections[0].code!}
          />
        </div>
      </section>
      <section className="wrap cta">
        <h2>Run FaultLens on your own infrastructure.</h2>
        <a className="btn" href="/docs/deployment">
          Deployment guide <ArrowRight />
        </a>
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
        <a href="/docs">Return to the quickstart</a>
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
                <a key={r.url} href={r.url}>
                  {r.name}
                </a>
              ))}
            </>
          ) : (
            Array.from(new Set(guides.map((g) => g.group))).map((group) => (
              <div key={group}>
                <h4>{group}</h4>
                {guides
                  .filter((g) => g.group === group)
                  .map((g) => (
                    <a href={href(g)} key={g.slug} aria-current={current === g ? 'page' : undefined}>
                      {g.title}
                    </a>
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
            <a href="/#demo" className="btn">
              <Play />
              Explore demo
            </a>
            <a className="btn secondary" href="/app?signup=1">
              Create account
            </a>
          </div>
        )}
        {current.sections.map((s) => (
          <section key={s.title} id={anchor(s.title)}>
            <h2>
              <a href={'#' + anchor(s.title)}>{s.title}</a>
            </h2>
            <p>{s.text}</p>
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
            <a href={href(guides[index - 1])}>
              <ArrowLeft />
              {guides[index - 1].title}
            </a>
          )}
          {index < guides.length - 1 && (
            <a href={href(guides[index + 1])}>
              {guides[index + 1].title}
              <ArrowRight />
            </a>
          )}
        </div>
      </article>
      <nav className="contents" aria-label="On this page">
        <h4>On this page</h4>
        {current.sections.map((s) => (
          <a key={s.title} href={'#' + anchor(s.title)}>
            {s.title}
          </a>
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
          <a href="/docs">Documentation</a>
          <a href="/docs/installation">Installation</a>
          <a href="/docs/troubleshooting">Troubleshooting</a>
          <a href="https://github.com/divy-dawda/FaultLens">GitHub</a>
          <a href="/app">Sign in</a>
        </div>
      </footer>
    </>
  )
}
