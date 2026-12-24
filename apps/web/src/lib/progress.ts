import { FINISHED, type RunEvent, type RunState } from '@orbit/sdk'

/** What we know about one step from the live events. Amounts are whole base units. */
export type StepNow = {
  to: string
  venue?: string
  amount?: string
  quote?: string
  paid?: string
  received?: string
  hash?: string
  refusedWith?: number
  /** Only in a Full Orbit: the leg, its own run, how it ended and what is left of the dollar. */
  leg?: string
  child?: string
  ended?: string
  left?: string | null
}
export type Progress = {
  state: RunState
  steps: StepNow[] /** The step that is going on. -1 before the first. */
  now: number
  startedAt: string | null
  at: string | null
  done: boolean /** Why it ended, if Halley said so. */
  reason: string | null
}

export const fresh: Progress = { state: 'REQUESTED', steps: [], now: -1, startedAt: null, at: null, done: false, reason: null }

/** Adds one event to what we know. */
export function learn(p: Progress, e: RunEvent): Progress {
  const next = { ...p, startedAt: p.startedAt ?? e.at, at: e.at }
  if (e.kind === 'run.state') {
    const state = e.body.to as RunState
    return { ...next, state, done: FINISHED.includes(state), reason: typeof e.body.reason === 'string' ? e.body.reason : p.reason }
  }
  if (e.kind !== 'step.state') return next
  const { step, from: _, ...rest } = e.body as { step: number; from: string } & StepNow
  const steps = [...p.steps]
  steps[step] = { ...steps[step], ...rest }
  return { ...next, steps, now: Math.max(p.now, step) }
}
const SENT = ['SUBMITTED', 'CONFIRMED', 'RECONCILED', 'CHECKED']
export const isSent = (s: StepNow | undefined) => !!s && SENT.includes(s.to)
export const isOver = (s: StepNow | undefined) => s?.to === 'RECONCILED' || s?.to === 'CHECKED'
