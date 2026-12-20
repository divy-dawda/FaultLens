import { useState } from 'react'
import {
  Activity,
  ArrowRight,
  Boxes,
  ChevronRight,
  Cloud,
  Database,
  Layers,
  Network,
  Radio,
  Search,
  Server,
  TriangleAlert,
  Unplug,
} from 'lucide-react'
import { age, latency, serviceType, type Incident, type Service, type Snapshot } from './model'
import './dependencies.css'

type Target = Service & { calls: NonNullable<Service['calls']> }
const kinds = ['Database', 'Cache', 'External API', 'Messaging', 'RPC', 'Service']
const icons = { database: Database, cache: Layers, api: Cloud, messaging: Radio, rpc: Network }
const rate = (s: Target) => s.calls.errors / s.calls.count
const percent = (value: number) =>
  value > 0 && value < 0.0001 ? '<0.01%' : (100 * value).toFixed(2) + '%'

export function Dependencies({
  data,
  select,
  incident,
  connect,
}: {
  data: Snapshot
  select: (s: Service) => void
  incident: (i: Incident) => void
  connect: () => void
}) {
  const [search, query] = useState('')
  const [kind, filter] = useState('')
  const [order, sort] = useState('Issues first')
  const all = data.services.filter((s): s is Target => !!s.calls)
  const calls = all.reduce((n, s) => n + s.calls.count, 0)
  const errors = all.reduce((n, s) => n + s.calls.errors, 0)
  const active = data.incidents.filter((i) => !i.end && all.some((s) => s.name === i.service))
  const rows = all.filter(
    (s) =>
      (!kind || serviceType(s) === kind) &&
      [s.name, s.category, serviceType(s), ...s.calls.callers, ...s.calls.operations.map((o) => o.name)]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  const rank = (s: Target) =>
    order === 'Most calls'
      ? s.calls.count
      : order === 'Highest P95'
        ? s.calls.ms
        : order === 'Highest error rate'
          ? rate(s)
          : (s.state === 'down' ? 4 : s.state === 'degraded' ? 2 : 0) + rate(s)
  rows.sort((a, b) => rank(b) - rank(a) || b.calls.count - a.calls.count || a.name.localeCompare(b.name))
  if (!all.length)
    return (
      <article className="card depEmpty">
        <Unplug size={30} />
        <h2>Waiting for dependency calls</h2>
        <p>
          Make a request that queries a database or calls another service. If you only see your backend,
          check that discovery starts before your app loads.
        </p>
        <button className="outline" onClick={connect}>
          Review connection <ArrowRight size={15} />
        </button>
      </article>
    )
  const metrics = [
    { label: 'Dependencies', value: all.length.toLocaleString(), Icon: Boxes },
    { label: 'Total calls', value: calls.toLocaleString(), Icon: Activity },
    { label: 'Failed calls', value: errors.toLocaleString(), Icon: TriangleAlert },
    { label: 'Call error rate', value: percent(errors / calls), Icon: Radio },
  ]
  return (
    <>
      <div className="card depMetrics">
        {metrics.map(({ label, value, Icon }) => (
          <div key={label}>
            <small>
              <Icon size={16} />
              {label}
            </small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {!!active.length && (
        <article className="card depAlerts">
          {active.slice(0, 3).map((i) => (
            <button key={i.id} onClick={() => incident(i)}>
              <TriangleAlert size={18} />
              <span>
                <b>{i.title}</b>
                <small>{i.detection.evidence?.detail || i.reason}</small>
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
        </article>
      )}
      <div className="filters depFilters">
        <label>
          <Search size={16} />
          <input
            aria-label="Search dependencies"
            placeholder="Search names, callers or operations"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        <select aria-label="Dependency type" value={kind} onChange={(e) => filter(e.target.value)}>
          <option value="">All types</option>
          {kinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select aria-label="Sort dependencies" value={order} onChange={(e) => sort(e.target.value)}>
          {['Issues first', 'Highest P95', 'Highest error rate', 'Most calls'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <small>
          {rows.length} of {all.length} dependencies
        </small>
      </div>
      <article className="card depTable">
        <div className="scroll">
          <table aria-label="Discovered dependencies">
            <thead>
              <tr>
                {[
                  'Dependency',
                  'Status',
                  'Called by',
                  'Calls',
                  'P95 latency',
                  'Error rate',
                  'Last seen',
                  '',
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const Icon = s.type ? icons[s.type] : Server
                const c = s.calls
                return (
                  <tr key={s.name} onClick={() => select(s)}>
                    <td>
                      <button
                        className="depName"
                        onClick={(e) => {
                          e.stopPropagation()
                          select(s)
                        }}
                      >
                        <span>
                          <Icon size={18} />
                        </span>
                        <span>
                          {s.name}
                          <small>
                            {serviceType(s)}
                            {s.category && s.category !== serviceType(s) ? ' · ' + s.category : ''}
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <span
                        className={
                          'tag ' +
                          (s.state === 'down'
                            ? 'red'
                            : s.state === 'degraded' || c.errors
                              ? 'yellow'
                              : 'green')
                        }
                      >
                        <i />
                        {s.state === 'down'
                          ? 'Down'
                          : s.state === 'degraded'
                            ? 'Degraded'
                            : c.errors
                              ? 'Errors seen'
                              : 'Healthy'}
                      </span>
                    </td>
                    <td data-label="Called by" title={c.callers.join(', ')}>
                      {c.callers[0] || 'Unknown'}
                      {c.callers.length > 1 && ' +' + (c.callers.length - 1)}
                    </td>
                    <td data-label="Calls">{c.count.toLocaleString()}</td>
                    <td data-label="P95 latency">{latency(c.ms)}</td>
                    <td data-label="Error rate" className={c.errors ? 'bad' : ''}>
                      {percent(rate(s))}
                      <small>{c.errors.toLocaleString()} failed</small>
                    </td>
                    <td data-label="Last seen">
                      {data.now - c.last < 2000 ? 'Just now' : age(data.now - c.last)}
                    </td>
                    <td>
                      <ChevronRight size={16} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!rows.length && <div className="empty">No matching dependencies</div>}
      </article>
      <p>
        Each dependency call counts separately. A failed call can be handled by the application without
        failing the entire request. “Errors seen” means calls failed in this window without an active
        incident.
      </p>
    </>
  )
}
