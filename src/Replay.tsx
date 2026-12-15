import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  RotateCcw,
  CheckCircle2,
  Clock3,
  Activity,
  TriangleAlert,
  Radio,
} from 'lucide-react'
import { type Incident, time, latency } from './model'
import './replay.css'

export function Detection({ item }: { item: Incident }) {
  const d = item.detection
  return (
    <section className="detection">
      <div className="between">
        <b>
          <Activity size={16} />
          {d.rule}
        </b>
        <small>{d.operation}</small>
      </div>
      <p>{d.explanation}</p>
      {!item.critical && (
        <div className="numbers">
          <div>
            <small>Baseline median</small>
            <b>{d.median === null ? 'Learning' : latency(d.median)}</b>
          </div>
          <div>
            <small>Alert threshold</small>
            <b>{latency(d.limit)}</b>
          </div>
          <div>
            <small>Observed</small>
            <b>{latency(d.observed)}</b>
          </div>
        </div>
      )}
    </section>
  )
}

export function Replay({ item, back }: { item: Incident; back: () => void }) {
  const [step, seek] = useState(0)
  const [playing, play] = useState(false)
  const [speed, setSpeed] = useState(1)
  const list = useRef<HTMLDivElement>(null)
  const events = item.events
  const last = events.length - 1
  const current = events[step]
  const seen = events.slice(0, step + 1)
  const resolved = current.kind === 'resolved'
  const detected = seen.some((e) => e.kind === 'detected')
  const label = resolved ? 'Recovered' : detected ? 'Detected' : 'Early signals'
  const stamp = (at: number) => time(at) + '.' + String(at % 1000).padStart(3, '0')

  useEffect(() => {
    if (!playing) return
    if (step >= last) {
      play(false)
      return
    }
    const timer = setTimeout(() => seek(step + 1), 1550 / speed)
    return () => clearTimeout(timer)
  }, [playing, step, speed, last])
  useEffect(() => {
    const box = list.current
    const row = box?.children[step] as HTMLElement | undefined
    if (box && row) box.scrollTop = row.offsetTop - (box.clientHeight - row.clientHeight) / 2
  }, [step])

  function jump(n: number) {
    play(false)
    seek(n)
  }
  return (
    <section className="replay">
      <div className="between">
        <h3>{item.title}</h3>
        <span className={'tag ' + (resolved ? 'green' : detected && item.critical ? 'red' : 'yellow')}>
          {label}
        </span>
      </div>
      <small>
        {item.id} · {new Date(events[0].at).toLocaleDateString()} ·{' '}
        {item.end ? 'Resolved incident' : 'Snapshot of ongoing incident'}
        {item.detection.rule === 'Imported incident' ? ' · Imported evidence' : ''}
      </small>
      <div className="replayGraph" aria-label="Recorded request path">
        {item.path.map((service, i) => {
          const reported = seen.some((e) => e.service === service)
          const touched = reported || detected
          const state = resolved
            ? 'healthy'
            : !touched
              ? 'pending'
              : service === item.service && item.critical
                ? 'down'
                : 'degraded'
          return (
            <div className="stepNode" key={i}>
              {i > 0 && <ArrowRight size={17} />}
              <div className={state}>
                <b>
                  <i className={state} />
                  {service}
                </b>
                <small>
                  {resolved
                    ? 'Recovered'
                    : !touched
                      ? 'Waiting'
                      : service === item.service
                        ? item.critical
                          ? 'Error'
                          : 'Slow'
                        : 'Affected'}
                </small>
              </div>
            </div>
          )
        })}
      </div>
      <div className="eventInfo" aria-live="polite">
        <div className="between">
          <b>{current.label}</b>
          <small>{stamp(current.at)}</small>
        </div>
        <p>{current.detail}</p>
        <small>
          {current.hits} affected {current.hits === 1 ? 'request' : 'requests'}
          {current.ms !== undefined ? ' · ' + latency(current.ms) : ''} · Trace{' '}
          {current.traceId.slice(0, 10)}
        </small>
      </div>
      <input
        type="range"
        min="0"
        max={last}
        value={step}
        aria-label="Replay position"
        aria-valuetext={current.label}
        onChange={(e) => jump(+e.target.value)}
      />
      <div className="player">
        <button
          className="icon"
          aria-label="Previous event"
          disabled={!step}
          onClick={() => jump(step - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          className="primary"
          onClick={() => {
            if (step === last) seek(0)
            play(!playing)
          }}
        >
          {playing ? (
            <>
              <Pause />
              Pause
            </>
          ) : step === last ? (
            <>
              <RotateCcw />
              Restart
            </>
          ) : (
            <>
              <Play />
              Play
            </>
          )}
        </button>
        <button
          className="icon"
          aria-label="Next event"
          disabled={step === last}
          onClick={() => jump(step + 1)}
        >
          <ChevronRight size={18} />
        </button>
        <small>
          Event {step + 1} of {events.length}
        </small>
        <select value={speed} onChange={(e) => setSpeed(+e.target.value)} aria-label="Playback speed">
          {[0.5, 1, 2, 4].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </div>
      <div className="eventList" ref={list} aria-label="Recorded events">
        {events.map((e, i) => {
          const Icon =
            e.kind === 'resolved'
              ? CheckCircle2
              : e.kind === 'detected'
                ? Radio
                : e.kind === 'caller'
                  ? ArrowLeft
                  : e.kind === 'impact'
                    ? Clock3
                    : TriangleAlert
          return (
            <button key={i} aria-current={i === step ? 'step' : undefined} onClick={() => jump(i)}>
              <Icon size={15} />
              <span>{e.label}</span>
              <small>{stamp(e.at)}</small>
            </button>
          )
        })}
      </div>
      <div className="between replayFooter">
        <button className="link" onClick={back}>
          <ArrowLeft />
          Investigation
        </button>
        <small>Playback advances by event</small>
      </div>
    </section>
  )
}
