import { FINISHED, type RunEvent, type RunState } from '@orbit/sdk'
import { howLong } from './format.ts'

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
  reason: string | null /** The trade that brought its dollar home after the lap had ended, and how long after it had left. */
  late: { hash: string; received: string; seconds: number } | null
}

export const fresh: Progress = { state: 'REQUESTED', steps: [], now: -1, startedAt: null, at: null, done: false, reason: null, late: null }

/** Adds one event to what we know. */
export function learn(p: Progress, e: RunEvent): Progress {
  const late = (e.kind === 'lap.home' ? e.body : e.body.late) as Progress['late'] | undefined
  // Without a trade, it had never left.
  const next = { ...p, startedAt: p.startedAt ?? e.at, at: e.at, late: late?.hash ? late : p.late }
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

/** Where the dollar of a lap that we dropped is now. */
export function whereNow({ steps, late }: Progress): string {
  if (late) return `Its dollar came home all the same, ${howLong(late.seconds)} after it left.`
  if (steps.some(s => s?.to === 'SUBMITTED' || s?.to === 'UNKNOWN_SUBMISSION')) return 'We do not know yet whether its last payment landed.'
  if (!steps.some(s => s?.to === 'CONFIRMED' || isOver(s))) return 'It never left, so nothing was spent.'
  return 'What it was carrying is still in our own test account.'
}
