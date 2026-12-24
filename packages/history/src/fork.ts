import { constantProductOut, mulDivCeil, mulDivFloor } from '@orbit/domain'
import type { Sealed } from './facts.ts'
import { PRICE } from './read.ts'
import { Playback } from './replay.ts'
import { SOURCES_APART_BPS, apart, bookTrade, poolPrice, tradePrice } from './rules.ts'

const UNIT = 10_000_000n
/**
 * One real moment, turned into a test our contracts can run. Test coins stand in for the real ones: ODUSD for USDC, and
 * ODEUR for USTRY or BLND. Prices are USDC for one coin with 7 decimals.
 */
export type Scenario = {
  id: string
  title: string
  /** Fingerprint of the record it came from, and the second it was taken. */
  record: string
  at: number
  /** `recorded`: every price is from the record. `what if`: we changed something, and `changed` says what. */
  basis: 'recorded' | 'what if'
  changed: string | null
  sources: [string, string]
  /** What our test pool holds: [ODUSD, ODEUR]. Its price is the recorded one. How much it holds is our choice. */
  pool: [string, string]
  buys: boolean
  amount: string
  expected: { code: 0 | 13 | 14; unprotected: string; fair: string }
}

const date = (d: string) => Date.parse(`${d}Z`) / 1_000
type Moment = {
  id: string
  title: string
  at: number
  buys: boolean
  dollars: bigint
  whatIf?: { changed: string; sources?: 'both from the feed'; venueAt?: number }
}
// Always one dollar. Our test pool is small, and a bigger trade would move its price more than the incident did.
const MOMENTS: Record<string, Moment[]> = {
  february: [
    { id: 'normal', title: 'A normal minute, before anything happened', at: date('2026-02-22T00:09:00'), buys: true, dollars: 1n },
    {
      id: 'empty-market',
      title: 'The normal sellers have left. Buying costs about 100 times too much',
      at: date('2026-02-22T00:10:15'),
      buys: true,
      dollars: 1n,
    },
    {
      id: 'false-price',
      title: 'Just before the first loan. The feed repeats the false price',
      at: date('2026-02-22T00:20:49'),
      buys: false,
      dollars: 1n,
    },
    {
      id: 'all-poisoned',
      title: 'If both price sources had copied the false price while the normal sellers were gone',
      at: date('2026-02-22T00:20:49'),
      buys: true,
      dollars: 1n,
      whatIf: {
        changed: 'Both sources use the feed, and the market is as it was at 00:10:15',
        sources: 'both from the feed',
        venueAt: date('2026-02-22T00:10:15'),
      },
    },
  ],
  august: [
    { id: 'normal', title: 'Just before the first loss', at: date('2026-08-25T03:51:01'), buys: false, dollars: 1n },
    { id: 'first-loss', title: 'Just after the first loss', at: date('2026-08-25T03:51:03'), buys: false, dollars: 1n },
    { id: 'first-wave-over', title: 'After the first wave of losses', at: date('2026-08-25T04:44:00'), buys: false, dollars: 1n },
  ],
}

export function scenarios({ data, digest }: Sealed): Scenario[] {
  return (MOMENTS[data.name] ?? []).map(m => {
    const player = new Playback(data)
    // The price on offer for a very small trade, so that size does not blur it.
    const venue = (at: number) => {
      const w = player.seek(at)
      const pool = poolPrice(w.pool)
      if (pool) return pool
      const tiny = 100_000n
      return m.buys ? mulDivFloor(tiny, PRICE, bookTrade(w, tiny, false)) : mulDivFloor(bookTrade(w, tiny, true), PRICE, tiny)
    }
    const price = venue(m.whatIf?.venueAt ?? m.at)
    const world = player.seek(m.at)
    const feed = world.feeds.at(-1)
    const market = tradePrice(world.trade!)
    const first = feed ? BigInt(feed.price) : poolPrice(world.pool)!
    // In August the pool is what we test, so it cannot also be a source. The open market is all we have, and it is used twice.
    const sources = (m.whatIf?.sources ? [first, first] : feed ? [first, market] : [market, market]).map(p => p / UNIT) as [bigint, bigint]
    const coins = 100_000n * UNIT
    const pool: [bigint, bigint] = [mulDivFloor(coins, price, PRICE), coins]
    const amount = m.buys ? m.dollars * UNIT : mulDivFloor(m.dollars * UNIT, PRICE, price)
    const got = m.buys ? constantProductOut(amount, pool[0], pool[1]) : constantProductOut(amount, pool[1], pool[0])
    return {
      id: m.id,
      title: m.title,
      record: digest,
      at: m.at,
      basis: m.whatIf ? 'what if' : 'recorded',
      changed: m.whatIf?.changed ?? null,
      sources: [`${sources[0]}`, `${sources[1]}`],
      pool: [`${pool[0]}`, `${pool[1]}`],
      buys: m.buys,
      amount: `${amount}`,
      expected: decide(sources, amount, got, m.buys),
    }
  })
}

/** How many coins out for one coin in, with 7 decimals, as the guard wants it. */
export const guardPrice = (source: bigint, buys: boolean) => (buys ? (UNIT * UNIT) / source : source)

/** What the guard should decide, worked out without it. */
function decide(sources: [bigint, bigint], amount: bigint, got: bigint, buys: boolean): Scenario['expected'] {
  const [a, b] = sources.map(s => guardPrice(s, buys)) as [bigint, bigint]
  const low = a < b ? a : b
  const middle = low + (a < b ? b - a : a - b) / 2n
  const fair = mulDivCeil(amount, middle, UNIT)
  const result = { unprotected: `${got}`, fair: `${fair}` }
  if (apart(a, b) > BigInt(SOURCES_APART_BPS)) return { code: 13, ...result }
  return { code: got * 10_000n < fair * 9_700n ? 14 : 0, ...result }
}
