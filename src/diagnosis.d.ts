import type { Incident } from './model'
export function analyze(
  item: Incident,
  incidents?: Incident[],
): {
  id: string
  title: string
  strength: string
  facts: string[]
  check: string
  fix: string
  verify: string
}
export function analysisReport(item: Incident, incidents: Incident[]): string[]
