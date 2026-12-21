import { useEffect, useState } from 'react'
import { Mail, MessageSquare, MessagesSquare, Send, RotateCcw, Check } from 'lucide-react'
import { api, type Project } from './Account'
import './alerts.css'

const channels = ['email', 'slack', 'discord'] as const
type Channel = (typeof channels)[number]
const names = { email: 'Email', slack: 'Slack', discord: 'Discord' }
const icons = { email: Mail, slack: MessageSquare, discord: MessagesSquare }
const states = { pending: 'Queued', sent: 'Accepted', limited: 'Limit reached', failed: 'Failed' }
type Settings = {
  errors: boolean
  latency: boolean
  recovery: boolean
  hits: number
  ms: number
  channels: Channel[]
  canEmail: boolean
  history: {
    channel: Channel
    phase: string
    incident: string | null
    state: keyof typeof states
    updated: number
    attempts: number
  }[]
}

export function AlertSettings({ project, email }: { project: Project; email: string }) {
  const path = 'projects/' + project.id + '/alerts'
  const [form, setForm] = useState<Settings>()
  const [history, setHistory] = useState<Settings['history']>([])
  const [urls, setUrls] = useState({ slack: '', discord: '' })
  const [enabled, setEnabled] = useState<Channel[]>([])
  const [dirty, edit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [status, note] = useState('')
  function load(settings: Settings) {
    setForm(settings)
    setHistory(settings.history)
    setEnabled(settings.channels)
    setUrls({ slack: '', discord: '' })
    edit(false)
  }
  useEffect(() => {
    let active = true
    api<Settings>(path)
      .then((data) => {
        if (active) load(data)
      })
      .catch((err) => {
        if (active) fail(err.message)
      })
    return () => {
      active = false
    }
  }, [path])
  useEffect(() => {
    if (!form || busy) return
    let active = true
    const timer = setTimeout(
      () => {
        api<Settings>(path)
          .then((data) => {
            if (active) setHistory(data.history)
          })
          .catch(() => {
            if (active) fail('Could not refresh delivery history. Reopen alert settings to retry.')
          })
      },
      history.some((row) => row.state === 'pending') ? 2500 : 15000,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [path, history, busy, form])
  async function update(test?: Channel) {
    if (!form || busy) return
    setBusy(true)
    fail('')
    note('')
    try {
      const destination = (channel: 'slack' | 'discord') =>
        enabled.includes(channel) ? urls[channel].trim() || null : false
      const result = await api<Settings>(
        path,
        test
          ? { action: 'test', channel: test }
          : {
              action: 'save',
              email: enabled.includes('email'),
              slack: destination('slack'),
              discord: destination('discord'),
              errors: form.errors,
              latency: form.latency,
              recovery: form.recovery,
              hits: form.hits,
              ms: form.ms,
            },
      )
      load(result)
      note(
        test
          ? 'Test requested. Check delivery history below.'
          : enabled.length
            ? 'Alert settings saved.'
            : 'Alerts are off.',
      )
    } catch (err) {
      fail((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!form)
    return error ? (
      <p role="alert" className="bad">
        {error}
      </p>
    ) : (
      <p>Loading alert settings…</p>
    )
  return (
    <form
      className="alertSettings"
      onSubmit={(e) => {
        e.preventDefault()
        update()
      }}
      onChange={() => {
        edit(true)
        note('')
        fail('')
      }}
    >
      <h3>{project.name}</h3>
      <p>
        Choose where to send incident summaries and links.{' '}
        <a className="link" href="/docs/alerts" target="_blank" rel="noreferrer">
          Setup guide
        </a>
      </p>
      <fieldset disabled={busy}>
        <legend>Delivery channels</legend>
        {channels.map((channel) => {
          const Icon = icons[channel]
          const on = enabled.includes(channel)
          const saved = form.channels.includes(channel)
          return (
            <div className="alertRoute" key={channel}>
              <div>
                <label>
                  <input
                    type="checkbox"
                    disabled={channel === 'email' && !form.canEmail}
                    checked={on}
                    onChange={() =>
                      setEnabled(on ? enabled.filter((c) => c !== channel) : [...enabled, channel])
                    }
                  />
                  <Icon size={16} />
                  {names[channel]}
                </label>
                {on && saved && (
                  <button
                    type="button"
                    className="link"
                    disabled={dirty}
                    aria-label={'Send test to ' + names[channel]}
                    onClick={() => update(channel)}
                  >
                    <Send size={14} /> Send test
                  </button>
                )}
              </div>
              {channel === 'email' ? (
                <small>
                  {form.canEmail ? email : 'Requires a verified address and a configured mail server.'}
                </small>
              ) : on ? (
                <input
                  type="password"
                  autoComplete="off"
                  aria-label={names[channel] + ' webhook URL'}
                  required={!saved}
                  maxLength={512}
                  value={urls[channel]}
                  placeholder={
                    saved
                      ? 'Webhook saved · paste a URL to replace it'
                      : channel === 'slack'
                        ? 'https://hooks.slack.com/services/…'
                        : 'https://discord.com/api/webhooks/…'
                  }
                  onChange={(e) => setUrls({ ...urls, [channel]: e.target.value })}
                />
              ) : saved ? (
                <small>Saving removes this webhook and its queued deliveries.</small>
              ) : null}
            </div>
          )
        })}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Notification rules</legend>
        <div className="alertTypes">
          {(['errors', 'latency', 'recovery'] as const).map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={form[key]}
                onChange={() => setForm({ ...form, [key]: !form[key] })}
              />
              {{ errors: 'Errors', latency: 'Latency', recovery: 'Recovery' }[key]}
            </label>
          ))}
        </div>
        <div className="alertLimits">
          <label>
            Min. affected requests
            <input
              type="number"
              required
              min={3}
              max={10000}
              value={Number.isNaN(form.hits) ? '' : form.hits}
              onChange={(e) => setForm({ ...form, hits: e.target.valueAsNumber })}
            />
          </label>
          <label>
            Min. latency (ms)
            <input
              type="number"
              required
              min={0}
              max={3600000}
              readOnly={!form.latency}
              value={Number.isNaN(form.ms) ? '' : form.ms}
              onChange={(e) => setForm({ ...form, ms: e.target.valueAsNumber })}
            />
          </label>
        </div>
        <small>
          These rules filter detected incidents. Latency uses the measurement at detection. Set it to 0
          to accept any latency spike.
        </small>
      </fieldset>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <div className="alertActions">
        <button className="primary" disabled={busy || !dirty}>
          <Check />
          Save changes
        </button>
        <span role="status">{status || (dirty ? 'Save before sending a test.' : '')}</span>
      </div>
      <hr />
      <h3>Recent deliveries</h3>
      {!history.length && <p>No deliveries yet. Save a channel to send a test.</p>}
      {history.map((row, i) => (
        <div className="delivery" key={i}>
          <div>
            <b>{names[row.channel]}</b> · {row.incident ? row.incident + ' ' + row.phase : 'Test'}
            <small>{new Date(row.updated).toLocaleString()}</small>
          </div>
          <span className={'deliveryState ' + row.state}>
            {row.state === 'pending' && row.attempts > 0 ? (
              <>
                <RotateCcw size={12} /> Retrying
              </>
            ) : (
              states[row.state]
            )}
          </span>
        </div>
      ))}
    </form>
  )
}
