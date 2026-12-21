import { useState } from 'react'
import {
  ArrowRight,
  Check,
  Copy,
  FolderPlus,
  KeyRound,
  Box,
  Plug,
  Radio,
  Send,
  ShieldCheck,
  Trash2,
  Eye,
  EyeOff,
  Layers,
} from 'lucide-react'
import { api, type Account, type Project } from './Account'
import { sdkArchive, sdkInstall, sdkStart } from './sdk'
import { Repositories } from './Source'
import { pythonInstall, pythonInit, javaAgent, javaStart, goInstall, traceConfig } from './languages'

type Issued = { keyId: string; token: string }
export function ProjectList({
  projects,
  select,
  manage,
  create,
}: {
  projects: Project[]
  select: (id: string) => void
  manage: (p: Project) => void
  create: () => void
}) {
  return (
    <>
      {!projects.length ? (
        <article className="card welcome">
          <div className="projectIcon">
            <Layers />
          </div>
          <h2>Connect your first project</h2>
          <p>
            Give your application a private dashboard for traces, latency and incidents. Use a separate
            project for each environment you want to monitor.
          </p>
          <button className="primary" onClick={create}>
            <FolderPlus />
            Create project
          </button>
        </article>
      ) : (
        <article className="card">
          <header>
            <h2>My projects</h2>
            <small>Last 15 minutes</small>
          </header>
          {projects.map((p) => (
            <div key={p.id} className="projectRow">
              <div className="projectIcon">
                <Box />
              </div>
              <button onClick={() => select(p.id)} className="projectName">
                {p.name}
                <small>
                  {p.last
                    ? 'Last trace at ' + new Date(p.last).toLocaleTimeString()
                    : 'Waiting for traces'}
                </small>
              </button>
              <div>
                <b>{p.count.toLocaleString()}</b>
                <small>Requests</small>
              </div>
              <div>
                <b>{p.count ? ((100 * p.errors) / p.count).toFixed(1) + '%' : '—'}</b>
                <small>Error rate</small>
              </div>
              <div>
                <b className={p.active ? 'bad' : ''}>{p.active}</b>
                <small>Active incidents</small>
              </div>
              <button className="outline" onClick={() => manage(p)}>
                <KeyRound />
                Connect
              </button>
              <button className="icon" aria-label={'Open ' + p.name} onClick={() => select(p.id)}>
                <ArrowRight size={18} />
              </button>
            </div>
          ))}
        </article>
      )}
      <article className="card demoCard">
        <div className="projectIcon">
          <Radio />
        </div>
        <div>
          <h2>Demo store</h2>
          <p>
            Explore seven simulated services, inject faults and replay incidents. This demo is shared
            across accounts.
          </p>
        </div>
        <button className="outline" onClick={() => select('demo')}>
          Open demo <ArrowRight />
        </button>
      </article>
    </>
  )
}

export function CreateProject({ created }: { created: (id: string, key: Issued) => void }) {
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('')
  return (
    <form
      className="create"
      onSubmit={async (e) => {
        e.preventDefault()
        const name = new FormData(e.currentTarget).get('name')
        setBusy(true)
        fail('')
        try {
          const data = await api<Issued & { id: string }>('projects', { name })
          created(data.id, data)
        } catch (err) {
          fail((err as Error).message)
        } finally {
          setBusy(false)
        }
      }}
    >
      <p>
        Only your account can view this project's data. You'll receive a key to connect your services.
      </p>
      <label className="field">
        Project name
        <div>
          <Box />
          <input name="name" required maxLength={60} placeholder="Checkout staging" autoFocus />
        </div>
      </label>
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
      <button className="primary wide" disabled={busy}>
        {busy ? 'Creating…' : 'Create project'}
        <ArrowRight />
      </button>
    </form>
  )
}

// Send a real OTLP/HTTP request to the same endpoint as an instrumented service.
async function sendSample(token: string) {
  const hex = (n: number) =>
    Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, '0')).join(
      '',
    )
  const traceId = hex(16),
    root = hex(8),
    start = Date.now() - 100
  const resourceSpans = ['sample-gateway', 'sample-api'].map((service, i) => ({
    resource: { attributes: [{ key: 'service.name', value: { stringValue: service } }] },
    scopeSpans: [
      {
        spans: [
          {
            name: 'FaultLens connection test',
            traceId,
            spanId: i ? hex(8) : root,
            parentSpanId: i ? root : '',
            startTimeUnixNano: String(start + i * 16) + '000000',
            endTimeUnixNano: String(start + 80 - i * 8) + '000000',
          },
        ],
      },
    ],
  }))
  const res = await fetch('/v1/traces', {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', 'x-faultlens-key': token },
    body: JSON.stringify({ resourceSpans }),
  })
  if (!res.ok) throw Error('Could not send the test trace. Check that the key is still active.')
  return traceId
}

export function Connection({
  project: p,
  initial,
  account,
  open,
}: {
  project: Project
  initial?: Issued
  account: Account
  open: () => void
}) {
  const [issued, setIssued] = useState(initial),
    [visible, reveal] = useState(false),
    [copied, copy] = useState('')
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false),
    [sample, setSample] = useState('')
  const [confirm, revoke] = useState(''),
    [format, choose] = useState('Auto')
  const [service, rename] = useState('checkout-api')
  const [shell, setShell] = useState('Environment')
  const otlp = ['Python', 'Java', 'Go', 'OTLP'].includes(format)
  const token = issued?.token
  const includesKey =
    token && format !== 'Node.js' && format !== 'Express' && (!otlp || shell === 'Environment')
  const endpoint = location.origin + '/v1/traces'
  function snippet(secret: string) {
    const name = service || 'checkout-api'
    if (format === 'Auto')
      return [
        'FAULTLENS_SERVICE_NAME=' + name,
        'FAULTLENS_ENDPOINT=' + endpoint,
        'FAULTLENS_KEY=' + secret,
      ].join('\n')
    if (format === 'Express')
      return [
        "import mongoose from 'mongoose'",
        "import { connectFaultLens } from './faultlens-express.mjs'",
        '',
        '// After creating app, before registering routes',
        'connectFaultLens(app, {',
        "  service: '" + name + "',",
        "  endpoint: '" + endpoint + "',",
        '  mongo: mongoose.connection,',
        '})',
        '',
        '// Add this option to your existing database connection',
        'await mongoose.connect(uri, { monitorCommands: true })',
      ].join('\n')
    if (format === 'Collector')
      return [
        'exporters:',
        '  otlphttp/faultlens:',
        '    traces_endpoint: ' + endpoint,
        '    encoding: json',
        '    compression: none',
        '    headers:',
        '      x-faultlens-key: ' + secret,
      ].join('\n')
    if (format === 'Node.js')
      return [
        "import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base'",
        "import { resourceFromAttributes } from '@opentelemetry/resources'",
        "import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'",
        '',
        'const exporter = new OTLPTraceExporter({',
        "  url: '" + endpoint + "',",
        "  headers: { 'x-faultlens-key': process.env.FAULTLENS_KEY }",
        '})',
        'const provider = new BasicTracerProvider({',
        "  resource: resourceFromAttributes({ 'service.name': '" + name + "' }),",
        '  spanProcessors: [new SimpleSpanProcessor(exporter)]',
        '})',
        "const span = provider.getTracer('example').startSpan('hello')",
        'span.end()',
        'await provider.shutdown()',
      ].join('\n')
    return traceConfig(name, endpoint, secret, shell)
  }
  async function run(work: () => Promise<void>) {
    setBusy(true)
    fail('')
    try {
      await work()
    } catch (err) {
      fail((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function clip(value: string, label = value === token ? 'key' : 'snippet') {
    try {
      await navigator.clipboard.writeText(value)
      copy(label)
      setTimeout(() => copy(''), 2000)
    } catch {
      fail('Clipboard unavailable. Reveal and copy the value manually.')
    }
  }
  function command(value: string, label: string) {
    return (
      <div className="sdkCommand">
        <pre>{value}</pre>
        <button
          className="icon"
          aria-label={'Copy ' + label + ' command'}
          title={'Copy ' + label + ' command'}
          onClick={() => clip(value, label)}
        >
          {copied === label ? <Check /> : <Copy />}
        </button>
      </div>
    )
  }
  const keyPath = 'projects/' + p.id + '/keys'
  return (
    <div className="connection">
      <div className="between">
        <h3>{p.name}</h3>
        <span className={'tag ' + (p.last ? 'green' : 'yellow')}>
          {p.appLast ? 'Application connected' : p.last ? 'Test trace received' : 'Waiting for traces'}
        </span>
      </div>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <h4>
        <KeyRound />
        1. Save your ingestion key
      </h4>
      {token ? (
        <>
          <p>This key is shown once. Keep it in your server's secret store.</p>
          <div className="secret">
            <code>{visible ? token : 'fl_••••••••••••••' + token.slice(-6)}</code>
            <button
              className="icon"
              aria-label={visible ? 'Hide key' : 'Reveal key'}
              onClick={() => reveal(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
            <button className="icon" aria-label="Copy key" onClick={() => clip(token)}>
              {copied === 'key' ? <Check /> : <Copy />}
            </button>
          </div>
        </>
      ) : (
        <p>Use a saved key or generate a new one. Each key can only send telemetry to this project.</p>
      )}
      <details open={!token}>
        <summary>Manage keys ({p.keys.length})</summary>
        {p.keys.map((k) => (
          <div className="keyRow" key={k.id}>
            <b>…{k.hint}</b>
            <small>{new Date(k.created).toLocaleDateString()}</small>
            {confirm === k.id ? (
              <>
                <button className="link" onClick={() => revoke('')}>
                  Cancel
                </button>
                <button
                  className="link bad"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(keyPath + '/' + k.id + '/revoke', {})
                      if (issued?.keyId === k.id) {
                        setIssued(undefined)
                        reveal(false)
                      }
                      revoke('')
                      await account.refresh()
                    })
                  }
                >
                  Confirm revoke
                </button>
              </>
            ) : (
              <button className="link" onClick={() => revoke(k.id)}>
                <Trash2 />
                Revoke
              </button>
            )}
          </div>
        ))}
        <button
          className="outline"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const key = await api<Issued>(keyPath, {})
              setIssued(key)
              setSample('')
              reveal(false)
              await account.refresh()
            })
          }
        >
          Generate key
        </button>
      </details>
      <h4>
        <Plug />
        2. Connect your application
      </h4>
      <div className="tabs connectors">
        {['Auto', 'Python', 'Java', 'Go', 'Express', 'Node.js', 'OTLP', 'Collector'].map((x) => (
          <button key={x} aria-pressed={format === x} onClick={() => choose(x)}>
            {x === 'Auto' ? 'Node SDK' : x === 'Node.js' ? 'Test span' : x}
          </button>
        ))}
      </div>
      {format !== 'Collector' && (
        <label className="serviceInput">
          Service name
          <input
            value={service}
            placeholder="checkout-api"
            maxLength={64}
            onChange={(e) => rename(e.target.value.replace(/[^a-z0-9._-]/gi, ''))}
          />
        </label>
      )}
      {format === 'Auto' ? (
        <>
          <p>
            Run this in the backend folder using Node.js 22.15 or newer. For GitHub source locations, use
            the archive below instead.
          </p>
          {command(sdkInstall, 'install')}
          <a className="link" href={sdkArchive} download>
            Download SDK archive
          </a>
          <p>
            Save these variables in your private backend .env file. Replace any previous tracing
            connector.
          </p>
        </>
      ) : otlp ? (
        <>
          {format === 'Python' && (
            <>
              <p>
                In your active virtual environment, install your app’s dependencies first. Then install
                the Python agent and matching integrations.
              </p>
              {command(pythonInstall, 'Python install')}
            </>
          )}
          {format === 'Java' && (
            <p>
              <a href={javaAgent} className="link">
                Download the OpenTelemetry Java agent
              </a>{' '}
              and place it next to your application JAR.
            </p>
          )}
          {format === 'Go' && (
            <>
              <p>In your Go module, install the HTTP trace exporter.</p>
              {command(goInstall, 'Go install')}
            </>
          )}
          {format === 'OTLP' && (
            <p>
              Use any instrumented server with an OTLP/HTTP protobuf exporter. For JSON exporters, change
              the protocol to http/json.
            </p>
          )}
          <div className="tabs" role="group" aria-label="Configuration format">
            {['Environment', 'PowerShell', 'Bash'].map((x) => (
              <button key={x} aria-pressed={shell === x} onClick={() => setShell(x)}>
                {x}
              </button>
            ))}
          </div>
          <p>
            {shell === 'Environment'
              ? 'Set these variables in your backend environment. They enable traces only.'
              : 'Run in ' +
                shell +
                ' and enter your key at the hidden prompt. Start the app in the same session.'}
          </p>
        </>
      ) : format === 'Express' ? (
        <>
          <p>
            <a className="link" download href="/faultlens-express.mjs">
              Download the Express connector
            </a>{' '}
            next to your app file. Use Node.js 22.14+ and set FAULTLENS_KEY on the server. Replace any
            previous FaultLens middleware.
          </p>
          <p>
            Discover MongoDB commands and outbound HTTP hosts automatically.{' '}
            <a href="/docs/express" className="link" target="_blank" rel="noreferrer">
              Setup guide
            </a>
          </p>
        </>
      ) : format === 'Collector' ? (
        <p>
          Add this exporter to your Collector and include otlphttp/faultlens in the traces pipeline. Use
          a reachable host when running in another container.
        </p>
      ) : (
        <>
          <p>
            Save this as trace.mjs and put the key in FAULTLENS_KEY. Use Node.js 22 and run node
            trace.mjs after installing these packages.
          </p>
          <pre>
            npm install @opentelemetry/sdk-trace-base@2.8.0 @opentelemetry/resources@2.8.0
            @opentelemetry/exporter-trace-otlp-http@0.219.0
          </pre>
        </>
      )}
      <pre>{snippet(token && visible ? token : 'YOUR_INGESTION_KEY')}</pre>
      <button className="link" onClick={() => clip(snippet(token || 'YOUR_INGESTION_KEY'))}>
        <Copy />
        {copied === 'snippet' ? 'Copied' : includesKey ? 'Copy configuration with key' : 'Copy snippet'}
      </button>
      {otlp && (
        <>
          {format === 'Python' && (
            <>
              <p>
                Place these lines before importing your framework or drivers, then start the app
                normally.
              </p>
              {command(pythonInit, 'Python startup')}
            </>
          )}
          {format === 'Java' && (
            <>
              <p>Replace app.jar with your application’s filename.</p>
              {command(javaStart, 'Java start')}
            </>
          )}
          {format === 'Go' && (
            <p>
              Initialize the tracer provider using the Go example in the guide below. Instrument your
              handlers and clients to see dependencies.
            </p>
          )}
          <p>
            Restart the service, make a request and check Traces. Review exported attributes for secrets
            before using production traffic.{' '}
            <a className="link" target="_blank" rel="noreferrer" href="/docs/languages">
              Language setup guide
            </a>
          </p>
        </>
      )}
      {format === 'Auto' && (
        <>
          <p>Replace server.js with your entry file and start the app.</p>
          {command(sdkStart, 'start')}
          <p>
            Make a request, then open Dependencies. Public API hostnames are sent by default.{' '}
            <a className="link" target="_blank" rel="noreferrer" href="/docs/discovery">
              Coverage and privacy
            </a>
          </p>
        </>
      )}
      <details>
        <summary>Connect GitHub source locations</summary>
        <Repositories key={service} project={p} account={account} service={service} />
      </details>
      <h4>
        <ShieldCheck />
        3. Verify ingestion
      </h4>
      <p aria-live="polite">
        {sample && 'Test trace ' + sample.slice(0, 10) + ' accepted. '}
        {p.appLast
          ? 'Application trace received at ' +
            new Date(p.appLast).toLocaleTimeString() +
            '. Check the service map.'
          : p.last || sample
            ? 'The endpoint works. Waiting for your application to send its first trace.'
            : token
              ? 'Waiting for a trace. You can send a two-service sample to test the endpoint.'
              : 'Waiting for your application. Generate a new key to send a test trace here.'}
      </p>
      <div className="actions">
        {token && (
          <button
            className="outline"
            disabled={busy}
            onClick={() =>
              run(async () => {
                setSample(await sendSample(token))
                await account.refresh()
              })
            }
          >
            <Send />
            Send test trace
          </button>
        )}
        <button className="primary" onClick={open}>
          Open dashboard <ArrowRight />
        </button>
      </div>
    </div>
  )
}
