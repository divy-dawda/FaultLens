import { useState, type ReactNode } from 'react'
import { BrainCircuit, ChartGantt, Search, Wrench, ListChecks, Code2, FileCode2 } from 'lucide-react'
import { Source } from './Source'
import { locate } from './github'
import type { Project } from './Account'
import { analyze } from './diagnosis'
import type { Incident } from './model'
import './analysis.css'

export function Analysis({
  item,
  incidents,
  children,
  project,
  configure,
}: {
  item: Incident
  incidents: Incident[]
  children: ReactNode
  project?: Project
  configure: (service: string) => void
}) {
  const [tab, show] = useState('analysis')
  const frame = locate(item, project?.repositories)
  const result = analyze(item, incidents)
  return (
    <div className="investigation">
      <div className="investigationTabs" role="group" aria-label="Investigation view">
        <button aria-pressed={tab === 'analysis'} onClick={() => show('analysis')}>
          <BrainCircuit />
          AI analysis
        </button>
        <button aria-pressed={tab === 'trace'} onClick={() => show('trace')}>
          <ChartGantt />
          Trace &amp; evidence
        </button>
        <button aria-pressed={tab === 'code'} onClick={() => show('code')}>
          <Code2 /> Code
        </button>
      </div>
      {tab === 'code' ? (
        <Source
          key={frame?.url || frame?.repo}
          frame={frame}
          configure={
            project
              ? () => configure(frame?.service || item.detection.evidence?.caller || item.service)
              : undefined
          }
        />
      ) : tab === 'trace' ? (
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
          {frame && (
            <button className="analysisLocation" onClick={() => show('code')}>
              <FileCode2 size={16} />
              {frame.kind} · {frame.path}:{frame.line}
            </button>
          )}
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
