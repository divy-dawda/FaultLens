import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowRight,
  Boxes,
  ChevronDown,
  CirclePlay,
  CreditCard,
  Database,
  Globe2,
  Layers,
  ListTree,
  Network,
  Pause,
  Play,
  RotateCcw,
  ScanSearch,
  ShoppingCart,
  UserRound,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'

const cases = [
  {
    name: 'Payment outage',
    target: 0,
    duration: 812,
    rate: '18.4%',
    route: 'POST /checkout',
    reason: 'Payments returned HTTP 503. The error reached Orders and the API Gateway.',
    action: 'POST /charge',
  },
  {
    name: 'Slow cache',
    target: 1,
    duration: 720,
    rate: '0.2%',
    route: 'GET /products',
    reason: 'A Redis read took 720 ms. Products waited for the cache before responding to the gateway.',
    action: 'GET catalog',
  },
  {
    name: 'Database timeout',
    target: 2,
    duration: 1050,
    rate: '12.6%',
    route: 'GET /users/me',
    reason: 'PostgreSQL timed out during a lookup. Users passed the error back to the API Gateway.',
    action: 'SELECT user',
  },
]
const nodes = [
  { name: 'API Gateway', icon: Globe2, ms: 112 },
  { name: 'Orders', icon: ShoppingCart, ms: 64 },
  { name: 'Products', icon: Boxes, ms: 42 },
  { name: 'Users', icon: UserRound, ms: 57 },
  { name: 'Payments', icon: CreditCard, ms: 31 },
  { name: 'Redis', icon: Layers, ms: 12 },
  { name: 'PostgreSQL', icon: Database, ms: 26 },
]
const modes = ['Service map', 'Trace', 'Replay']

export function Demo() {
  const [scenario, change] = useState(0),
    [view, switchView] = useState(0)
  const [step, seek] = useState(0),
    [playing, play] = useState(false)
  const c = cases[scenario],
    chain = [0, 1 + c.target, 4 + c.target],
    leaf = nodes[chain[2]].name,
    caller = nodes[chain[1]].name
  const milestones = [
    'All services healthy',
    c.name + ' begins',
    caller + ' affected',
    'Gateway affected',
    'Incident detected',
    'Service recovers',
  ]
  useEffect(() => {
    if (view !== 2 || !playing) return
    if (step === 5) {
      play(false)
      return
    }
    const timeout = setTimeout(() => seek(step + 1), 1550)
    return () => clearTimeout(timeout)
  }, [step, view, playing])
  function choose(i: number) {
    switchView(i)
    seek(0)
    play(i === 2)
  }
  function state(id: number) {
    const position = chain.indexOf(id)
    if (position < 0 || (view === 2 && (step < 3 - position || step === 5))) return 'ok'
    return position === 2 && scenario !== 1 ? 'fail' : 'warn'
  }
  function duration(id: number) {
    return state(id) === 'ok' ? nodes[id].ms : c.duration + [58, 26, 0][chain.indexOf(id)]
  }
  return (
    <div className="tourFrame" id="demo">
      <section className="tour" aria-label="Interactive sample incident">
        <div className="tourTop">
          <div className="tourTabs">
            {modes.map((label, i) => {
              const Icon = [Network, ListTree, CirclePlay][i]
              return (
                <button key={label} aria-pressed={view === i} onClick={() => choose(i)}>
                  <Icon />
                  {label}
                </button>
              )
            })}
          </div>
          <label className="scenarioPick">
            <span className={scenario === 1 ? 'warn' : 'fail'} />
            {c.name}
            <ChevronDown />
            <select
              aria-label="Example incident"
              value={scenario}
              onChange={(e) => {
                change(+e.target.value)
                choose(0)
              }}
            >
              {cases.map((item, i) => (
                <option key={item.name} value={i}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="tourGrid">
          <div className="tourStage">
            {view === 1 ? (
              <div className="tourWaterfall">
                <div>
                  <b>{c.route}</b>
                  <small>{duration(0)} ms</small>
                </div>
                {chain.map((id, i) => (
                  <div className="waterRow" key={id}>
                    <span>
                      {nodes[id].name} <small>{i === 2 ? c.action : c.route}</small>
                    </span>
                    <div>
                      <div
                        className={state(id)}
                        style={{
                          marginLeft: i * 2 + '%',
                          width: (duration(id) / duration(0)) * 100 + '%',
                        }}
                      />
                    </div>
                    <small>{duration(id)} ms</small>
                  </div>
                ))}
              </div>
            ) : (
              <div className="tourMap">
                <svg viewBox="0 0 700 286" fill="none" aria-hidden="true">
                  {nodes.slice(1).map((_, i) => {
                    const first = i < 3,
                      y = 143 + ((i % 3) - 1) * 98
                    const path = first
                      ? 'M 172 143 H 205 Q 224 143 224 ' +
                        (143 + Math.sign(y - 143) * 19) +
                        ' V ' +
                        (y - Math.sign(y - 143) * 19) +
                        ' Q 224 ' +
                        y +
                        ' 243 ' +
                        y +
                        ' H 276'
                      : 'M 424 ' + y + ' H 528'
                    return (
                      <g className={state(i + 1)} key={i}>
                        <path d={path} stroke="currentColor" strokeOpacity=".57" strokeWidth="1.6" />
                        <circle r="3" fill="currentColor">
                          <animateMotion
                            dur={first ? '2.8s' : '2.2s'}
                            path={path}
                            repeatCount="indefinite"
                          />
                        </circle>
                        <path
                          d={'M ' + (first ? 267 : 519) + ' ' + (y - 4) + 'l5 4-5 4'}
                          stroke="currentColor"
                          strokeWidth="1.7"
                        />
                      </g>
                    )
                  })}
                </svg>
                {nodes.map(({ name, icon: Icon }, i) => (
                  <div
                    key={name}
                    className={'tourNode ' + state(i)}
                    style={{
                      left: (i === 0 ? 14 : i < 4 ? 50 : 86) + '%',
                      top: (i === 0 ? 50 : 50 + ((((i - 1) % 3) - 1) * 98) / 2.86) + '%',
                    }}
                  >
                    <Icon />
                    <span>
                      {name}
                      <small>{duration(i)} ms</small>
                    </span>
                    <i />
                  </div>
                ))}
              </div>
            )}
            {view === 2 && (
              <div className="tourPlayer">
                <button
                  onClick={() => {
                    if (step === 5) seek(0)
                    play(!playing)
                  }}
                  aria-label={playing ? 'Pause replay' : 'Play replay'}
                >
                  {playing ? <Pause /> : step === 5 ? <RotateCcw /> : <Play />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={5}
                  aria-label="Replay event"
                  value={step}
                  onChange={(e) => {
                    play(false)
                    seek(+e.target.value)
                  }}
                />
                <small>{step + 1} / 6</small>
              </div>
            )}
          </div>
          <div className="tourDetail">
            {view === 2 ? (
              <>
                <div className="detailLabel">
                  <CirclePlay />
                  Incident replay
                </div>
                <h3>{milestones[step]}</h3>
                <p aria-live="polite">
                  {
                    [
                      'The example request completes within its usual range.',
                      leaf + ' is the first service to show a change.',
                      'The ' + caller + ' service depends on ' + leaf + ' for this request.',
                      c.route + ' now takes ' + (c.duration + 58) + ' ms.',
                      c.reason,
                      'Three healthy requests confirm recovery.',
                    ][step]
                  }
                </p>
                <div className="replaySteps">
                  <button
                    disabled={!step}
                    onClick={() => {
                      play(false)
                      seek(step - 1)
                    }}
                  >
                    <ChevronLeft />
                    Previous
                  </button>
                  <button
                    disabled={step === 5}
                    onClick={() => {
                      play(false)
                      seek(step + 1)
                    }}
                  >
                    Next
                    <ChevronRight />
                  </button>
                </div>
                <button className="tourAction" onClick={() => choose(0)}>
                  Return to map <Network />
                </button>
              </>
            ) : (
              <>
                <div className="detailLabel">
                  <ScanSearch />
                  Probable root cause
                </div>
                <h3>{view === 1 ? c.action : c.name}</h3>
                <p>{c.reason}</p>
                <div className="tourStats">
                  <span>
                    Error rate<b>{c.rate}</b>
                  </span>
                  <span>
                    P95 latency<b>{c.duration + 58} ms</b>
                  </span>
                </div>
                <button className="tourAction" onClick={() => choose(2)}>
                  <Play />
                  Replay incident <ArrowRight />
                </button>
              </>
            )}
          </div>
        </div>
        <div className="tourBottom">
          <span>
            <Activity />
            Simulated traffic
          </span>
          <span className="ok">Healthy</span>
          <span className="warn">Degraded</span>
          <span className="fail">Error</span>
        </div>
      </section>
    </div>
  )
}
