import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Github, Link2, Unlink, FileCode2 } from 'lucide-react'
import { api, type Account, type Project } from './Account'
import { preview, type Location } from './github'
import { sdkArchive } from './sdk'
import './source.css'

type Props = { project: Project; account: Account; service?: string }
export function Repositories({ project, account, service = '' }: Props) {
  const [name, setName] = useState(service)
  const [repo, setRepo] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const linked = project.repositories.find((r) => r.service === name.trim())
  async function save(service: string, value: string | null) {
    wait(true)
    fail('')
    try {
      await api('projects/' + project.id + '/repository', { service, repo: value })
      await account.refresh()
      setRepo('')
    } catch (err) {
      fail((err as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="repoSettings">
      <h3>
        <Github size={18} /> GitHub repositories
      </h3>
      <p>
        Match each service name to its repository. No token is required. Linking stores the repository
        name in this project.
      </p>
      {project.repositories.map((r) => (
        <div className="repoRow" key={r.service}>
          <div>
            <b>{r.service}</b>
            <small>{r.repo}</small>
          </div>
          <button
            className="link"
            disabled={busy}
            onClick={() => save(r.service, null)}
            aria-label={'Unlink ' + r.service}
          >
            <Unlink size={14} /> Unlink
          </button>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save(name, repo)
        }}
      >
        <label>
          Service name
          <input
            required
            maxLength={160}
            placeholder="orders-api"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          GitHub repository
          <input
            required
            placeholder="owner/repository"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
          />
        </label>
        <button className="outline" disabled={busy || !repo.trim() || !name.trim()}>
          <Link2 />
          {linked ? 'Update link' : 'Link repository'}
        </button>
      </form>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <p>
        For Node.js, install the source-enabled SDK from this server and set the repository root and
        deployed commit. Replace the placeholder before starting your service.
      </p>
      <pre>
        {'npm install ' +
          location.origin +
          sdkArchive +
          '\n\n# Backend environment\nFAULTLENS_SOURCE_ROOT=.\nFAULTLENS_COMMIT_SHA=FULL_40_CHARACTER_SHA'}
      </pre>
      <a className="link" href="/docs/github" target="_blank" rel="noreferrer">
        Node.js and OpenTelemetry setup <ExternalLink size={14} />
      </a>
    </div>
  )
}

export function Source({ frame, configure }: { frame?: Location; configure?: () => void }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof preview>>>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function load() {
    if (!frame?.url || busy) return
    wait(true)
    fail('')
    const abort = new AbortController()
    controller.current = abort
    try {
      setResult(await preview(frame, AbortSignal.any([abort.signal, AbortSignal.timeout(16000)])))
    } catch (err) {
      fail(
        err instanceof Error && err.name === 'Error'
          ? err.message
          : 'Could not load this preview. Check connectivity or open the file on GitHub.',
      )
    } finally {
      wait(false)
    }
  }
  return (
    <section className="codeView">
      {frame ? (
        <>
          <div className="sourceFrame">
            <b>
              <FileCode2 size={16} />
              {frame.kind} · {frame.service}
            </b>
            <code>
              {frame.path}:{frame.line}
            </code>
            {frame.fn && <span>{frame.fn}</span>}
            <small>
              {frame.repo || 'Repository unlinked'} · {frame.sha?.slice(0, 10) || 'Revision missing'}
            </small>
          </div>
          <p>
            {frame.kind === 'Exception frame'
              ? 'This frame comes from the reported exception. Check whether the error originated here or was rethrown.'
              : frame.kind === 'Caller frame'
                ? 'The triggering span has no code location. This is the nearest recorded caller.'
                : 'This is where the application started the operation. A dependency failure can originate outside this file.'}
          </p>
          {!frame.sha && (
            <p>Record the deployed Git commit on a new trace to enable exact GitHub links.</p>
          )}
          {frame.url && (
            <>
              <div className="sourceLinks">
                <a className="primary" href={frame.url} target="_blank" rel="noreferrer">
                  <Github />
                  Open on GitHub
                </a>
                {!result && (
                  <button className="outline" disabled={busy} onClick={load}>
                    {busy ? 'Loading…' : 'Preview public code'}
                  </button>
                )}
              </div>
              {!result && (
                <p className="modelNote">
                  Preview sends the repository, path and revision to GitHub. For private code, use Open
                  on GitHub with your signed-in account.
                </p>
              )}
              {error && (
                <p role="alert" className="bad">
                  {error}
                </p>
              )}
              {result && (
                <>
                  <pre className="sourceExcerpt" tabIndex={0}>
                    {result.lines.map((l) => (
                      <span className={l.number === frame.line ? 'focusLine' : ''} key={l.number}>
                        <i>{l.number}</i>
                        {l.text}
                        {'\n'}
                      </span>
                    ))}
                  </pre>
                  <h4>File history at deployment</h4>
                  {result.commits.map((c, index) => (
                    <a
                      key={c.sha}
                      className="fileCommit"
                      href={'https://github.com/' + frame.repo + '/commit/' + c.sha}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <code>{c.sha.slice(0, 8)}</code>
                      <span>
                        {c.title}
                        <small>
                          {c.date}
                          {index === 0 && result.changed ? ' · Changed line ' + frame.line : ''}
                        </small>
                      </span>
                      <ExternalLink size={14} />
                    </a>
                  ))}
                  {result.warning && <p>{result.warning}</p>}
                  <p>
                    {result.changed
                      ? 'The latest file change touched the recorded line. Compare it with a known healthy deployment before attributing the incident to this change.'
                      : 'No direct line change was confirmed in the latest available file patch.'}
                  </p>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <p>
          No application frame was recorded for this incident. Enable source locations before the next
          request. FaultLens cannot reconstruct a missing stack from timing data.
        </p>
      )}
      <div className="sourceLinks">
        {configure && (
          <button className="link" onClick={configure}>
            {frame?.repo ? 'Manage repositories' : 'Link repository'}
          </button>
        )}
        <a className="link" href="/docs/github" target="_blank" rel="noreferrer">
          Setup guide <ExternalLink size={14} />
        </a>
      </div>
    </section>
  )
}
