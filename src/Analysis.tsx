import { useState, type ReactNode } from 'react'
import { BrainCircuit, ChartGantt, Search, Wrench, ListChecks } from 'lucide-react'
import { analyze } from './diagnosis'
import type { Incident } from './model'
import './analysis.css'

export function Analysis({
  item,
  incidents,
  children,
}: {
  item: Incident
  incidents: Incident[]
  children: ReactNode
}) {
  const [evidence, show] = useState(false)
  const result = analyze(item, incidents)
  return (
    <div className="investigation">
      <div className="investigationTabs" role="group" aria-label="Investigation view">
        <button aria-pressed={!evidence} onClick={() => show(false)}>
          <BrainCircuit />
          AI analysis
        </button>
        <button aria-pressed={evidence} onClick={() => show(true)}>
          <ChartGantt />
          Trace &amp; evidence
        </button>
      </div>
      {evidence ? (
        children
      ) : (
        <>
          <section className={'hypothesis' + (result.id === 'unknown' ? ' uncertain' : '')}>
            <div className="between">
              <strong>{result.title}</strong>
              <span>{result.strength}</span>
            </div>
            <p>
              {item.path.join(' → ')} · {item.detection.operation}
            </p>
            <ul>
              {result.facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
          <div className="advice">
            <section>
              <Search />
              <div>
                <b>What to check</b>
                <p>{result.check}</p>
              </div>
            </section>
            <section>
              <Wrench />
              <div>
                <b>{result.id === 'unknown' ? 'Next step' : 'Suggested fix'}</b>
                <p>{result.fix}</p>
              </div>
            </section>
            <section>
              <ListChecks />
              <div>
                <b>Verify recovery</b>
                <p>{result.verify}</p>
              </div>
            </section>
          </div>
          <div className="modelNote">
            Generated locally from the detection trace. Verify before making changes.{' '}
            <a href="/docs/analysis" target="_blank" rel="noreferrer">
              How it works
            </a>
          </div>
        </>
      )}
    </div>
  )
}
