import { mulDivFloor } from '@orbit/domain'
import type { CapacityCandidate, CapacityPoint, StopReason, Trip } from '@orbit/sdk'
import { type Verdict, findLimit } from './search.ts'
import { type Judge, NoAnswer, SaidNo, type StopPlan, shortfall, trip, worth } from './trip.ts'

export const UNIT = 10_000_000n
/** The amounts every question tries first: 1 up to a million. */
export const GRID = [1n, 10n, 100n, 1_000n, 10_000n, 100_000n, 1_000_000n].map(n => n * UNIT)

/** In base units: 0.0000512 of a coin. */
const EDGE = 512

export type Candidate = {
  id: string
  name: string
  stops: StopPlan[]
  /** True when one formula covers every amount, so the exact edge can be found and nothing hides between two tries. */
  oneFormula: boolean
}
export type Question = { amount?: bigint | undefined; receive?: bigint | undefined; atLeast?: bigint | undefined }

/** Amounts pass if they arrive safely, fail if they would not, and are unknown if we could not tell. */
export const verdict = (t: Trip): Verdict =>
  t.state === 'healthy' || t.state === 'degraded' ? 'pass' : t.state === 'unknown' || t.state === 'stale' ? 'unknown' : 'fail'

/** How much can safely go this way, what stops more, and the answer for the exact amount asked about. */
export async function measure(c: Candidate, judge: Judge, question: Question): Promise<CapacityCandidate> {
  const probe = async (amount: bigint) => {
    const result = await trip(c.stops, amount, judge)
    return { trip: result, verdict: verdict(result) }
  }
  const { amount, receive, atLeast } = question
  const found = await findLimit({
    probe,
    grid: [...GRID, ...(amount ? [amount] : [])],
    closeEnough: c.oneFormula ? () => false : (pass, fail) => (fail > pass ? fail - pass : pass - fail) * 50n <= pass,
    maxProbes: c.oneFormula ? 2_000 : 28,
    width: c.oneFormula ? 1 : 4,
    ...(c.oneFormula ? { edge: EDGE } : {}),
  })
  // Within a few hundred-thousandths of the edge, rounding alone flips the answer back and forth. That is one range, not several.
  const passing = found.passing.reduce<typeof found.passing>((ranges, r) => {
    const last = ranges.at(-1)
    if (c.oneFormula && last && r.from - last.to <= BigInt(EDGE)) last.to = r.to
    else ranges.push({ ...r })
    return ranges
  }, [])
  const first = found.points[0]
  const base = first?.trip.returned ? ([BigInt(first.trip.returned), first.amount] as const) : null
  const point = (p: (typeof found.points)[number]): CapacityPoint => {
    const got = p.trip.returned ?? (c.stops.length === 1 ? (p.trip.stops[0]?.received ?? null) : null)
    // How much worse the rate is than for the smallest amount. A flat fee does not count as impact.
    const impact = got && base ? shortfall(mulDivFloor(base[0], p.amount, base[1]) || 1n, BigInt(got)) : null
    return { ...p.trip, verdict: p.verdict, priceImpactBps: impact }
  }
  // An edge is only exact when the very next amount fails.
  const oneStep = found.firstFailing === null || found.largestPassing === null || found.firstFailing === found.largestPassing + 1n
  const limit = found.points.find(p => p.amount === found.firstFailing)
  const shown = c.oneFormula
    ? found.points.filter(
        p => GRID.includes(p.amount) || p.amount === amount || p.amount === found.largestPassing || p.amount === found.firstFailing,
      )
    : found.points
  const asked = amount ? point(found.points.find(p => p.amount === amount)!) : null
  if (asked?.verdict === 'pass' && atLeast && BigInt(asked.returned!) < atLeast)
    Object.assign(asked, {
      verdict: 'fail',
      reason: 'below_minimum' satisfies StopReason,
      why: 'it would bring back less than the minimum you asked for',
    })
  return {
    id: c.id,
    name: c.name,
    points: shown.map(point),
    passing: passing.map(r => ({ from: r.from.toString(), to: r.to.toString() })),
    largestPassing: found.largestPassing?.toString() ?? null,
    firstFailing: found.firstFailing?.toString() ?? null,
    limitedBy: limit ? { venue: limit.trip.stoppedAt, reason: limit.trip.reason, why: limit.trip.why } : null,
    certainty: found.unsure ? 'incomplete' : c.oneFormula && oneStep ? 'exact' : 'sampled',
    asked,
    toReceive: receive ? await backwards(c, judge, receive) : null,
    checks: [],
  }
}

/** "I need exactly this much to arrive. How much must I send?" */
async function backwards(c: Candidate, judge: Judge, wanted: bigint): Promise<CapacityCandidate['toReceive']> {
  const [stop, ...more] = c.stops
  const no = (why: string, v: Verdict = 'unknown') => ({ wanted: wanted.toString(), send: null, lossBps: null, verdict: v, why })
  if (!stop?.need || more.length) return no('this only works for a single trade')
  try {
    const send = await stop.need(wanted)
    const fair = worth(judge, stop.from, stop.to, send)
    if (!fair) return { ...no('no agreed price'), send: send.toString() }
    const lossBps = shortfall(fair, wanted)
    const ok = Math.abs(lossBps) <= judge.stopLossBps
    return {
      wanted: wanted.toString(),
      send: send.toString(),
      lossBps,
      verdict: ok ? 'pass' : 'fail',
      why: ok ? null : 'it would cost far more than is fair',
    }
  } catch (error) {
    if (error instanceof SaidNo) return no(error.message, 'fail')
    if (error instanceof NoAnswer) return no(error.message)
    throw error
  }
}

/** Best first: for a chosen amount, whichever brings back most. Otherwise, whichever can carry most. */
export function rank(candidates: CapacityCandidate[], question: Question): { candidates: CapacityCandidate[]; best: string | null } {
  const score = (c: CapacityCandidate): bigint => {
    if (question.amount) return c.asked?.verdict === 'pass' ? BigInt(c.asked.returned!) : -1n
    if (question.receive) return c.toReceive?.verdict === 'pass' ? 10n ** 30n - BigInt(c.toReceive.send!) : -1n
    return BigInt(c.largestPassing ?? -1)
  }
  const sorted = candidates.toSorted((a, b) => (score(a) > score(b) ? -1 : score(a) < score(b) ? 1 : 0))
  return { candidates: sorted, best: sorted[0] && score(sorted[0]) >= 0n ? sorted[0].id : null }
}
