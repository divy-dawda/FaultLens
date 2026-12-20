import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  TriangleAlert,
  Timer,
  Boxes,
  Maximize2,
  Globe,
  Cloud,
  Package,
  ShoppingCart,
  Users,
  Layers,
  Database,
  CreditCard,
  Server,
  ScanLine,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react'
import {
  type Snapshot,
  type Incident,
  type Trace,
  type Service,
  age,
  time,
  latency,
  dependencyFailed,
  serviceType,
} from './model'

function Spark({ values, color, index }: { values: number[]; color: string; index: number }) {
  const min = Math.min(...values),
    range = Math.max(...values) - min || 1
  const pts = values.map((v, i) => [(i * 120) / (values.length - 1), 40 - ((v - min) / range) * 35])
  const path =
    pts.reduce(
      (d, [x, y], i) =>
        i
          ? d +
            ' Q ' +
            pts[i - 1].join(' ') +
            ' ' +
            [(x + pts[i - 1][0]) / 2, (y + pts[i - 1][1]) / 2].join(' ')
          : 'M 0 ' + y,
      '',
    ) +
    ' L ' +
    pts.at(-1)!.join(' ')
  return (
    <svg className="spark" viewBox="0 0 120 49" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={'fade' + index} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop stopColor={color} stopOpacity=".21" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path + ' V49 H0 Z'} fill={'url(#fade' + index + ')'} />
      <path
        d={path}
        stroke={color}
        strokeWidth="1.9"
        fill="none"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
export function Metrics({ data: d }: { data: Snapshot }) {
  const healthy = d.services.filter((s) => s.state === 'healthy').length
  return (
    <div className="metrics">
      {['Request rate', 'Error rate', 'P95 latency', 'Service health'].map((name, i) => {
        const Icon = [Activity, TriangleAlert, Timer, Boxes][i],
          color = ['#079e90', '#ed5260', '#8561e8', '#367ee9'][i]
        const value = d.metrics[i],
          prev = d.previous[i],
          delta = i === 1 ? value - prev : ((value - prev) / (prev || 1)) * 100
        const Direction = delta >= 0 ? ArrowUpRight : ArrowDownRight
        return (
          <article className="card metric" key={name}>
            <div className="metricLabel">
              <Icon size={17} color={color} />
              {name}
            </div>
            {i === 3 ? (
              <>
                <strong>
                  {healthy}
                  <span className="total"> / {d.services.length}</span>
                </strong>
                <small>Healthy services</small>
                <div className="blocks">
                  {[...d.services]
                    .sort(
                      (a, b) =>
                        ['healthy', 'degraded', 'down'].indexOf(a.state) -
                        ['healthy', 'degraded', 'down'].indexOf(b.state),
                    )
                    .slice(0, 16)
                    .map((s) => (
                      <i className={s.state} key={s.name} title={s.name + ' · ' + s.state} />
                    ))}
                </div>
              </>
            ) : (
              <>
                <strong>
                  {i === 2
                    ? value
                    : i === 0 && value > 0 && value < 0.05
                      ? '<0.1'
                      : value.toFixed(i === 1 ? 2 : 1)}
                  <span className={i === 1 ? 'percent' : ''}>{[' req/s', '%', ' ms'][i]}</span>
                </strong>
                <small
                  className={prev ? (delta > 0 === (i === 0) ? 'good' : 'bad') : ''}
                  title={'Compared with the previous ' + d.minutes + ' minutes'}
                >
                  {prev || i === 1 ? (
                    <>
                      <Direction size={15} />
                      {Math.abs(delta).toFixed(1)}
                      {i === 1 ? ' pp' : '%'}
                    </>
                  ) : (
                    'No baseline'
                  )}
                </small>
                <Spark index={i} color={color} values={d.history.map((h) => h[i])} />
              </>
            )}
          </article>
        )
      })}
    </div>
  )
}
const icons: Record<string, typeof Server> = {
  'API Gateway': Globe,
  Products: Package,
  Orders: ShoppingCart,
  Users,
  Redis: Layers,
  Payments: CreditCard,
  PostgreSQL: Database,
}
const order = ['API Gateway', 'Products', 'Orders', 'Users', 'Redis', 'Payments', 'PostgreSQL']
export function MapPanel({
  data,
  select,
  expand,
}: {
  data: Snapshot
  select: (s: Service) => void
  expand?: () => void
}) {
  const nodes = [...data.services].sort(
    (a, b) => order.indexOf(a.name) - order.indexOf(b.name) || a.name.localeCompare(b.name),
  )
  const levels = new Map(nodes.map((s) => [s.name, 0]))
  const placed = new Set<string>()
  for (let i = 0; i < nodes.length; i++) {
    const ready = nodes.filter(
      (n) => !placed.has(n.name) && data.links.every(([a, b]) => b !== n.name || placed.has(a)),
    )
    if (!ready.length) break
    for (const n of ready) {
      levels.set(n.name, i)
      placed.add(n.name)
    }
  }
  const cols = Array.from({ length: Math.max(0, ...levels.values()) + 1 }, (_, i) =>
    nodes.filter((s) => levels.get(s.name) === i),
  )
  const width = Math.max(666, cols.length * 222),
    height = Math.max(270, ...cols.map((c) => 90 * c.length))
  function pos(name: string) {
    const i = levels.get(name)!,
      col = cols[i]
    return [
      cols.length === 1 ? width / 2 : 108 + (i * (width - 216)) / (cols.length - 1),
      ((col.findIndex((n) => n.name === name) + 0.5) * height) / col.length,
    ]
  }
  function node(s: Service) {
    const Icon =
      s.type === 'database'
        ? Database
        : s.type === 'api'
          ? Cloud
          : Object.hasOwn(icons, s.name)
            ? icons[s.name]
            : Server
    return (
      <button
        key={s.name}
        className={'node ' + s.state}
        onClick={() => select(s)}
        title={s.name + ' · ' + serviceType(s) + ' · ' + s.state + ' · P95 over 10 seconds'}
      >
        <b>
          <Icon size={19} />
        </b>
        <span>
          {s.name}
          <small>{s.liveMs === null ? 'Idle' : latency(s.liveMs)}</small>
        </span>
        <i className={s.state} />
      </button>
    )
  }
  return (
    <article className="card map">
      <header>
        <h2>Service map</h2>
        <div className="legend">
          <span>
            <i className="healthy" />
            Healthy
          </span>
          <span>
            <i className="degraded" />
            Degraded
          </span>
          <span>
            <i className="down" />
            Down
          </span>
        </div>
        {expand && (
          <button className="icon" aria-label="Expand service map" onClick={expand}>
            <Maximize2 size={16} />
          </button>
        )}
      </header>
      <div className="canvas">
        <svg
          viewBox={'0 0 ' + width + ' ' + height}
          style={{ minWidth: width * 0.78, minHeight: height * 0.76 }}
          aria-label="Service dependencies"
        >
          {data.links.map(([a, b]) => {
            const [x, y] = pos(a),
              [u, v] = pos(b)
            const color =
              nodes.find((n) => n.name === b)?.state === 'down'
                ? '#ed6571'
                : nodes.find((n) => n.name === b)?.state === 'degraded'
                  ? '#eca83c'
                  : '#91a5b8'
            const start = x + 79,
              end = u - 82,
              mid = (start + end) / 2
            const path =
              u > x
                ? 'M' +
                  start +
                  ' ' +
                  y +
                  ' C' +
                  mid +
                  ' ' +
                  y +
                  ' ' +
                  mid +
                  ' ' +
                  v +
                  ' ' +
                  end +
                  ' ' +
                  v
                : 'M' +
                  (x - 78) +
                  ' ' +
                  y +
                  ' C' +
                  (x - 118) +
                  ' ' +
                  y +
                  ' ' +
                  (u - 118) +
                  ' ' +
                  v +
                  ' ' +
                  end +
                  ' ' +
                  v
            return (
              <g key={JSON.stringify([a, b])}>
                <path d={path} stroke={color} strokeWidth="1.7" fill="none" />
                <path
                  d={'M' + (end - 5) + ' ' + (v - 4) + 'l5 4-5 4'}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
                <circle r="2.6" fill={color}>
                  <animateMotion dur="2.5s" repeatCount="indefinite" path={path} />
                </circle>
              </g>
            )
          })}
          {nodes.map((s) => {
            const [x, y] = pos(s.name)
            return (
              <foreignObject key={s.name} x={x - 82} y={y - 35} width="164" height="72">
                {node(s)}
              </foreignObject>
            )
          })}
        </svg>
      </div>
      <div className="compactMap">
        {data.links.map(([a, b]) => (
          <div key={JSON.stringify([a, b])}>
            {node(nodes.find((s) => s.name === a)!)}
            <ArrowRight size={15} />
            {node(nodes.find((s) => s.name === b)!)}
          </div>
        ))}
        {nodes.filter((s) => !data.links.some((pair) => pair.includes(s.name))).map(node)}
      </div>
    </article>
  )
}
export function AlertPanel({
  data,
  open,
  all,
}: {
  data: Snapshot
  open: (i: Incident) => void
  all: () => void
}) {
  const i = data.incidents.find((i) => !i.end)
  return (
    <article className="card alert">
      <header>
        <h2>Active incidents</h2>
        <button className="link" onClick={all}>
          View all <ArrowRight />
        </button>
      </header>
      {i ? (
        <div className="alertBody">
          <div className="between">
            <span className={'tag ' + (i.critical ? 'red' : 'yellow')}>
              <TriangleAlert />
              {i.critical ? 'Critical' : 'Warning'}
            </span>
            <small>
              {i.id} <em>·</em> {age(data.now - i.start)}
            </small>
          </div>
          <h3>{i.title}</h3>
          <div className="reason">
            <div>
              <ScanLine size={16} />
              Probable root cause
            </div>
            <p>
              {i.reason.replace(/\.$/, '')}.{' '}
              {i.path.length > 1
                ? 'Impact detected in ' + i.path.slice(0, -1).reverse().join(' and ') + '.'
                : ''}
            </p>
          </div>
          <div className="between affected">
            <small>Affected requests</small>
            <b>{i.hits.toLocaleString()}</b>
          </div>
          <button className="outline wide" onClick={() => open(i)}>
            Investigate incident <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <div className="empty">
          <CheckCircle2 />
          No active incidents
        </div>
      )}
    </article>
  )
}
export function TraceTable({
  traces,
  open,
  all,
}: {
  traces: Trace[]
  open: (t: Trace) => void
  all?: () => void
}) {
  return (
    <article className="card table">
      <header>
        <h2>{all ? 'Recent traces' : 'Request traces'}</h2>
        {all && (
          <button className="link" onClick={all}>
            View all <ArrowRight />
          </button>
        )}
      </header>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {['Trace ID', 'Operation', 'Status', 'Duration', 'Spans', 'Time', ''].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {traces.map((t) => (
              <tr key={t.id} onClick={() => open(t)}>
                <td>
                  <button className="id">{t.id.slice(0, 10)}</button>
                </td>
                <td>{t.root.name}</td>
                <td>
                  <span
                    className={
                      'tag ' + (t.root.error ? 'red' : dependencyFailed(t) ? 'yellow' : 'green')
                    }
                  >
                    <i />
                    {t.root.error ? 'Error' : dependencyFailed(t) ? 'Dependency error' : 'OK'}
                  </span>
                </td>
                <td>
                  <div className="duration">
                    <div>
                      <b
                        style={{
                          width: Math.min(100, t.root.ms / 7) + '%',
                          background: t.root.error ? '#ee6672' : '#22b3a1',
                        }}
                      />
                    </div>
                    {latency(t.root.ms)}
                  </div>
                </td>
                <td>{t.spans.length}</td>
                <td>{time(t.root.start)}</td>
                <td>
                  <ChevronRight size={15} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!traces.length && <div className="empty">No matching traces</div>}
    </article>
  )
}
