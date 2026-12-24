import { constantProductIn, constantProductOut, mulDivCeil } from '@orbit/domain'
import type { Candidate } from './capacity.ts'
import { UNIT } from './capacity.ts'
import { type Judge, SaidNo, type StopPlan } from './trip.ts'

/** Our test pools as numbers. The contracts use the same formula, so the answers match them exactly. */
export type LabState = {
  /** What each pool holds: [ODUSD, ODEUR]. */
  pools: Record<'A' | 'B' | 'C', [bigint, bigint]>
  feeBps: bigint
  /** What one ODUSD is worth in ODEUR, with 7 decimals. */
  price: bigint
  stopLossBps: number
  tripLossBps: number
  /** The guard refuses to take in more than this of each coin, however good the price. */
  maxAmount: Record<'ODUSD' | 'ODEUR', bigint>
}

/** The fixed starting point that every test case uses. */
export const DEPTH_V1: LabState = {
  pools: { A: [100_000n * UNIT, 100_000n * UNIT], B: [1_000_000n * UNIT, 1_000_000n * UNIT], C: [1_000_000n * UNIT, 1_000_000n * UNIT] },
  feeBps: 30n,
  price: UNIT,
  stopLossBps: 300,
  tripLossBps: 500,
  maxAmount: { ODUSD: 200_000n * UNIT, ODEUR: 200_000n * UNIT },
}

export function labJudge(s: LabState): Judge {
  // Rounded up, exactly as the guard does it.
  const fair = (from: string, _to: string, amount: bigint) =>
    from === 'ODUSD' ? mulDivCeil(amount, s.price, UNIT) : mulDivCeil(amount, UNIT, s.price)
  return { fair, stopLossBps: s.stopLossBps, tripLossBps: s.tripLossBps }
}

export function labCandidates(s: LabState, from: string, to: string): Candidate[] {
  const stop = (pool: 'A' | 'B' | 'C', tokenIn: 'ODUSD' | 'ODEUR'): StopPlan => {
    const [usd, eur] = s.pools[pool]
    const [x, y] = tokenIn === 'ODUSD' ? [usd, eur] : [eur, usd]
    return {
      venue: `Pool ${pool}`,
      from: tokenIn,
      to: tokenIn === 'ODUSD' ? 'ODEUR' : 'ODUSD',
      basis: 'calculated',
      quote: amount => {
        if (amount > s.maxAmount[tokenIn]) throw new SaidNo('it is above the most the guard allows in one trade', 'too_large')
        return { received: constantProductOut(amount, x, y, s.feeBps), via: [] }
      },
      need: wanted => {
        if (wanted >= y) throw new SaidNo('the pool does not hold that much', 'no_depth')
        const send = constantProductIn(wanted, x, y, s.feeBps)
        if (send > s.maxAmount[tokenIn]) throw new SaidNo('it is above the most the guard allows in one trade', 'too_large')
        return send
      },
    }
  }
  const make = (id: string, name: string, ...stops: StopPlan[]): Candidate => ({ id, name, stops, oneFormula: true })
  if (from === 'ODUSD' && to === 'ODEUR')
    return [make('A', 'Pool A, the shallow one', stop('A', 'ODUSD')), make('B', 'Pool B, ten times deeper', stop('B', 'ODUSD'))]
  if (from === 'ODEUR' && to === 'ODUSD') return [make('C', 'Pool C', stop('C', 'ODEUR'))]
  if (from === 'ODUSD' && to === 'ODUSD')
    return [
      make('A>C', 'Out through Pool A, home through Pool C', stop('A', 'ODUSD'), stop('C', 'ODEUR')),
      make('B>C', 'Out through Pool B, home through Pool C', stop('B', 'ODUSD'), stop('C', 'ODEUR')),
    ]
  return []
}
