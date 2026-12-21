import type { Incident, SourceFrame } from './model'
import type { Project } from './Account'
export type Location = Omit<SourceFrame, 'kind'> & { kind: string; repo?: string; url?: string }
export function locate(item: Incident, repositories?: Project['repositories']): Location | undefined
export function preview(
  location: Location,
  signal: AbortSignal,
): Promise<{
  lines: { number: number; text: string }[]
  commits: { sha: string; title: string; date?: string }[]
  changed: boolean
  warning?: string
}>
