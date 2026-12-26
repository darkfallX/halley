import { BPS, mulDivCeil, mulDivFloor } from '@orbit/domain'
import type { PaperState, PaperStop, StopReason, Trip } from '@orbit/sdk'

/** The place answered, and the answer was no. */
export class SaidNo extends Error {
  readonly reason: StopReason
  constructor(message: string, reason: StopReason = 'refused') {
    super(message)
    this.reason = reason
  }
}
/** We could not get an answer. That says nothing about the place. */
export class NoAnswer extends Error {}

export type Asset = { code: string; issuer: string | null }
/** `path`: every coin on the way, first and last included, exactly enough to build a payment from. */
export type Quote = { received: bigint; via: string[]; path?: Asset[]; warning?: string }
export type StopPlan = {
  venue: string
  from: string
  to: string
  basis: PaperStop['basis']
  /** `used` holds every trade this trip has made so far, such as "USDC > EURC". */
  quote: (amount: bigint, used: Set<string>) => Quote | Promise<Quote>
  /** The least that must be sent for exactly this much to arrive. */
  need?: (wanted: bigint) => bigint | Promise<bigint>
}
/** `fair` is what an amount is worth in another coin, or null when no price could be agreed. */
export type Judge = { fair: (from: string, to: string, amount: bigint) => bigint | null; stopLossBps: number; tripLossBps: number }

/** Works out what would happen to this amount, stop by stop. It ends at the first stop that is not safe. */
export async function trip(stops: StopPlan[], amount: bigint, judge: Judge): Promise<Trip> {
  const seen: PaperStop[] = []
  const used = new Set<string>()
  let held = amount
  for (const plan of stops) {
    const stop = await visit(plan, held, judge, used)
    seen.push(stop)
    if (stop.state !== 'healthy' && stop.state !== 'degraded') {
      return {
        amount: amount.toString(),
        state: stop.state,
        returned: null,
        lossBps: null,
        stoppedAt: stop.venue,
        reason: stop.reason,
        why: stop.why,
        stops: seen,
      }
    }
    held = BigInt(stop.received!)
  }
  // Every stop had a fair price, so the whole trip has one too.
  const lossBps = shortfall(worth(judge, stops[0]!.from, stops.at(-1)!.to, amount)!, held)
  const over = Math.abs(lossBps) > judge.tripLossBps
  const warned = seen.find(s => s.state === 'degraded')
  return {
    amount: amount.toString(),
    state: over ? 'unsafe_under_policy' : warned ? 'degraded' : 'healthy',
    returned: held.toString(),
    lossBps,
    stoppedAt: null,
    reason: !over ? null : lossBps > 0 ? 'whole_trip' : 'too_good',
    why: over ? `the whole trip ${words(lossBps)}` : (warned?.why ?? null),
    stops: seen,
  }
}

/** One coin for the same coin needs no price: a USDC is worth a USDC, whatever that is in dollars. */
export const worth = (judge: Judge, from: string, to: string, amount: bigint) => (from === to ? amount : judge.fair(from, to, amount))

async function visit(plan: StopPlan, paid: bigint, judge: Judge, used: Set<string>): Promise<PaperStop> {
  const { venue, from, to, basis } = plan
  const ended = (
    state: PaperState,
    fault: PaperStop['fault'],
    reason: StopReason | null,
    why: string | null,
    more: Partial<PaperStop> = {},
  ): PaperStop => ({
    venue,
    from,
    to,
    basis,
    paid: paid.toString(),
    received: null,
    fair: null,
    lossBps: null,
    via: [],
    ...more,
    state,
    fault,
    reason,
    why,
  })
  let quote: Quote
  try {
    quote = await plan.quote(paid, used)
  } catch (error) {
    if (error instanceof SaidNo) return ended('unavailable', 'market', error.reason, error.message)
    return ended('unknown', 'ours', 'no_answer', (error as Error).message)
  }
  const seen = { received: quote.received.toString(), via: quote.via }
  if (quote.received <= 0n) return ended('unsafe_under_policy', 'market', 'below_floor', 'it would pay back nothing', seen)
  const fair = worth(judge, from, to, paid)
  if (fair === null) return ended('unknown', 'prices', 'no_price', `no agreed price for ${from} in ${to}`, seen)
  if (fair <= 0n) return ended('unknown', 'prices', 'no_price', 'the amount is too small to judge', seen)
  const lossBps = shortfall(fair, quote.received)
  const judged = { ...seen, fair: fair.toString(), lossBps }
  if (Math.abs(lossBps) > judge.stopLossBps)
    return ended('unsafe_under_policy', 'market', lossBps > 0 ? 'below_floor' : 'too_good', `it ${words(lossBps)}`, judged)
  return quote.warning ? ended('degraded', 'market', null, quote.warning, judged) : ended('healthy', null, null, null, judged)
}

/** Hundredths of a percent below what is fair, rounded against us. Below zero means more than fair. */
export function shortfall(fair: bigint, got: bigint): number {
  const missing = fair - got
  return Number(missing > 0n ? mulDivCeil(missing, BPS, fair) : -mulDivFloor(-missing, BPS, fair))
}
const words = (bps: number) =>
  bps > 0 ? `would lose ${(bps / 100).toFixed(2)}%` : `offers ${(-bps / 100).toFixed(2)}% more than is fair, which is suspicious`
