import { constantProductIn, constantProductOut, parseUnits } from '@orbit/domain'
import type { CapacityCandidate } from '@orbit/sdk'
import { describe, expect, it } from 'vitest'
import {
  DEPTH_V1,
  type Judge,
  NoAnswer,
  SaidNo,
  UNIT,
  type Verdict,
  findLimit,
  labCandidates,
  labJudge,
  measure,
  rank,
  shortfall,
  trip,
} from '../src/index.ts'

const u = (n: string) => parseUnits(n, 7)
const lab = async (from = 'ODUSD', to = 'ODEUR', question = {}, state = DEPTH_V1) =>
  Promise.all(labCandidates(state, from, to).map(c => measure(c, labJudge(state), question)))

describe('the fixed test case', () => {
  it('matches all 12 single trades to the last digit, with the right verdicts', async () => {
    const rows: [string, string, string, Verdict, Verdict][] = [
      ['1', '0.9969900', '0.9969990', 'pass', 'pass'],
      ['100', '99.6006981', '99.6900609', 'pass', 'pass'],
      ['1000', '987.1580343', '996.0069810', 'pass', 'pass'],
      ['10000', '9066.1089388', '9871.5803439', 'fail', 'pass'],
      ['100000', '49924.8873309', '90661.0893880', 'fail', 'fail'],
      ['1000000', '90884.2297174', '499248.8733099', 'fail', 'fail'],
    ]
    const open = { ...DEPTH_V1, maxAmount: { ODUSD: 10n ** 30n, ODEUR: 10n ** 30n } } // the last row is above the guard's fixed limit
    const [a, b] = (await lab('ODUSD', 'ODEUR', {}, open)) as [CapacityCandidate, CapacityCandidate]
    for (const [amount, outA, outB, okA, okB] of rows) {
      const [pa, pb] = [a, b].map(c => c.points.find(p => p.amount === u(amount).toString())!)
      expect([pa!.stops[0]!.received, pb!.stops[0]!.received, pa!.verdict, pb!.verdict]).toEqual([
        u(outA).toString(),
        u(outB).toString(),
        okA,
        okB,
      ])
    }
  })

  it('matches the three round trips, and stops the unsafe one at Pool A', async () => {
    const [ac, bc] = (await lab('ODUSD', 'ODUSD')) as [CapacityCandidate, CapacityCandidate]
    const at = (c: CapacityCandidate, amount: string) => c.points.find(p => p.amount === u(amount).toString())!
    expect(at(ac, '1').returned).toBe(u('0.9939980').toString())
    expect(at(bc, '10000').returned).toBe(u('9746.0453596').toString())
    expect(at(ac, '10000')).toMatchObject({ verdict: 'fail', returned: null, stoppedAt: 'Pool A', reason: 'below_floor' })
    // Without any protection the same money would have come back as this.
    const careless: Judge = { ...labJudge(DEPTH_V1), stopLossBps: 10_000, tripLossBps: 10_000 }
    expect((await trip(labCandidates(DEPTH_V1, 'ODUSD', 'ODUSD')[0]!.stops, u('10000'), careless)).returned).toBe(
      u('8957.9405877').toString(),
    )
  })

  it('finds the exact edge: nothing above it passes', async () => {
    for (const c of await lab()) {
      expect(c.certainty).toBe('exact')
      expect(c.passing).toEqual([{ from: UNIT.toString(), to: c.largestPassing }])
      const edge = BigInt(c.largestPassing!)
      expect(BigInt(c.firstFailing!)).toBe(edge + 1n)
      const [x, y] = DEPTH_V1.pools[c.id as 'A']
      const passes = (a: bigint) => constantProductOut(a, x, y) * 10_000n >= a * 9_700n
      expect(passes(edge)).toBe(true)
      expect(passes(BigInt(c.firstFailing!))).toBe(false)
      for (let a = edge + 1n; a < edge + 20_000n; a++) if (passes(a)) throw new Error(`${a} passes too`)
      for (let a = edge * 2n; a < edge * 400n; a = (a * 11n) / 10n) expect(passes(a)).toBe(false)
    }
  })

  it('a change to the fee or the input changes the answer the right way', async () => {
    const edge = async (change: Partial<typeof DEPTH_V1>) =>
      BigInt((await lab('ODUSD', 'ODEUR', {}, { ...DEPTH_V1, ...change }))[0]!.largestPassing ?? -1)
    const normal = await edge({})
    expect(await edge({ feeBps: 100n })).toBeLessThan(normal)
    expect(await edge({ feeBps: 0n })).toBeGreaterThan(normal)
    expect(await edge({ feeBps: 301n })).toBe(-1n) // the fee alone is over the limit, so nothing is safe
    expect(await edge({ stopLossBps: 100 })).toBeLessThan(normal)
    expect(await edge({ maxAmount: { ODUSD: 500n * UNIT, ODEUR: UNIT } })).toBe(500n * UNIT) // the limit on the way home does not matter here
    expect(constantProductOut(u('1000'), u('100000'), u('100000'), 30n)).toBe(u('987.1580343'))
    expect(constantProductOut(u('1000'), u('100000'), u('100000'), 100n)).toBeLessThan(u('987.1580343'))
  })

  it('says when a fixed limit stops it, rather than the price', async () => {
    const [, b] = await lab('ODUSD', 'ODEUR', {}, { ...DEPTH_V1, stopLossBps: 5_000, tripLossBps: 5_000 })
    expect(b!.largestPassing).toBe((200_000n * UNIT).toString())
    expect(b!.limitedBy).toMatchObject({ venue: 'Pool B', reason: 'too_large' })
  })
})

it('works backwards: the smallest amount that delivers exactly what is needed', async () => {
  for (const wanted of [1n, 7n, u('1'), u('123.4567891'), u('9000')]) {
    const send = constantProductIn(wanted, u('100000'), u('100000'))
    expect(constantProductOut(send, u('100000'), u('100000'))).toBeGreaterThanOrEqual(wanted)
    if (send > 1n) expect(constantProductOut(send - 1n, u('100000'), u('100000'))).toBeLessThan(wanted)
  }
  const { candidates, best } = rank(await lab('ODUSD', 'ODEUR', { receive: u('9000') }), { receive: u('9000') })
  expect(best).toBe('B')
  expect(candidates[1]!.toReceive).toMatchObject({ verdict: 'fail' })
  expect((await lab('ODUSD', 'ODEUR', { receive: u('100000') }))[0]!.toReceive).toMatchObject({
    verdict: 'fail',
    why: 'the pool does not hold that much',
  })
})

it('answers for the exact amount asked, and puts the better way first', async () => {
  const question = { amount: u('2500.5') }
  const { candidates, best } = rank(await lab('ODUSD', 'ODEUR', question), question)
  expect(best).toBe('B')
  expect(candidates.map(c => c.asked!.amount)).toEqual([u('2500.5').toString(), u('2500.5').toString()])
  const greedy = { amount: u('100'), atLeast: u('99.65') }
  const answers = rank(await lab('ODUSD', 'ODEUR', greedy), greedy)
  expect(answers.candidates.map(c => [c.id, c.asked!.verdict, c.asked!.reason])).toEqual([
    ['B', 'pass', null],
    ['A', 'fail', 'below_minimum'],
  ])
  const huge = { amount: u('150000') }
  expect(rank(await lab('ODUSD', 'ODEUR', huge), huge).best).toBeNull()
})

it('keeps price impact apart from the fee', async () => {
  const [a] = await lab()
  expect(a!.points[0]).toMatchObject({ lossBps: 31, priceImpactBps: 0 })
  const big = a!.points.find(p => p.amount === u('1000').toString())!
  expect(big.lossBps).toBe(129)
  expect(big.priceImpactBps).toBe(99)
})

describe('markets that do not behave simply', () => {
  const search = (passes: (n: number) => Verdict, more = {}) =>
    findLimit({
      probe: async a => ({ verdict: passes(Number(a)) }),
      grid: [1n, 10n, 100n, 1_000n, 10_000n],
      closeEnough: () => false,
      maxProbes: 500,
      ...more,
    })

  it('finds every separate range, not just the first', async () => {
    const found = await search(n => (n <= 37 || (n >= 800 && n <= 4_321) ? 'pass' : 'fail'))
    expect(found.passing).toEqual([
      { from: 1n, to: 37n },
      { from: 800n, to: 4_321n },
    ])
    expect(found).toMatchObject({ largestPassing: 4_321n, firstFailing: 4_322n, unsure: false })
  })

  it('handles all passing, none passing, and answers that are missing', async () => {
    expect(await search(() => 'pass')).toMatchObject({ largestPassing: 10_000n, firstFailing: null })
    expect(await search(() => 'fail')).toMatchObject({ largestPassing: null, firstFailing: 1n, passing: [] })
    expect(await search(n => (n < 500 ? 'pass' : 'unknown'))).toMatchObject({ largestPassing: 100n, firstFailing: null, unsure: true })
    expect((await search(n => (n < 5_000 ? 'pass' : 'fail'), { maxProbes: 8 })).probes).toBe(8)
  })

  it('never calls a sampled answer exact, or a missing answer a failure', async () => {
    const judge: Judge = { fair: (_f, _t, a) => a, stopLossBps: 300, tripLossBps: 500 }
    const make = (quote: (a: bigint) => { received: bigint; via: string[] }) => ({
      id: 'x',
      name: 'x',
      oneFormula: false,
      stops: [{ venue: 'V', from: 'a', to: 'b', basis: 'quoted' as const, quote }],
    })
    // Like the real network: past the order book's depth, a tiny pool takes the whole trade.
    const real = await measure(
      make(a => ({ received: a <= u('43210') ? a : u('937'), via: [] })),
      judge,
      {},
    )
    expect(real.certainty).toBe('sampled')
    expect([Number(real.largestPassing) <= Number(u('43210')), Number(real.firstFailing) > Number(u('43210'))]).toEqual([true, true])
    expect(Number(real.firstFailing) - Number(real.largestPassing)).toBeLessThanOrEqual(Number(real.largestPassing) / 50)
    const blind = await measure(
      make(a => {
        if (a > u('100')) throw new NoAnswer('offline')
        return { received: a, via: [] }
      }),
      judge,
      {},
    )
    expect(blind).toMatchObject({ certainty: 'incomplete', largestPassing: u('100').toString(), firstFailing: null, limitedBy: null })
    const thin = await measure(
      make(a => {
        if (a > u('100')) throw new SaidNo('nobody', 'no_depth')
        return { received: a, via: [] }
      }),
      judge,
      {},
    )
    expect(thin.limitedBy).toMatchObject({ reason: 'no_depth', venue: 'V' })
  })

  it('stops a trip whose small losses add up', async () => {
    const judge: Judge = { fair: (_f, _t, a) => a, stopLossBps: 300, tripLossBps: 500 }
    const lossy = (from: string, to: string) => ({
      venue: `${from}${to}`,
      from,
      to,
      basis: 'quoted' as const,
      quote: (a: bigint) => ({ received: (a * 975n) / 1000n, via: [] }),
    })
    expect(await trip([lossy('a', 'b'), lossy('b', 'c'), lossy('c', 'a')], UNIT, judge)).toMatchObject({
      state: 'unsafe_under_policy',
      reason: 'whole_trip',
      stoppedAt: null,
    })
  })

  it('says "too good" about a trip whose small gains add up, not that it loses money', async () => {
    const judge: Judge = { fair: (_f, _t, a) => a, stopLossBps: 300, tripLossBps: 500 }
    const rich = (from: string, to: string) => ({
      venue: `${from}${to}`,
      from,
      to,
      basis: 'quoted' as const,
      quote: (a: bigint) => ({ received: (a * 1025n) / 1000n, via: [] }),
    })
    expect(await trip([rich('a', 'b'), rich('b', 'c'), rich('c', 'a')], UNIT, judge)).toMatchObject({
      state: 'unsafe_under_policy',
      reason: 'too_good',
      lossBps: -768,
    })
  })
})

it('says that a trip loses money when it loses the smallest part we count', async () => {
  const judge: Judge = { fair: (_f, _t, a) => a, stopLossBps: 1, tripLossBps: 0 }
  const quote = (a: bigint) => ({ received: (a * 9_999n) / 10_000n, via: [] })
  const stop = { venue: 'V', from: 'a', to: 'b', basis: 'quoted' as const, quote }
  expect(await trip([stop], UNIT, judge)).toMatchObject({ state: 'unsafe_under_policy', reason: 'whole_trip', lossBps: 1 })
})

it('rounds a loss against us', () => {
  expect(shortfall(10_000n, 9_999n)).toBe(1)
  expect(shortfall(1_000_000n, 999_999n)).toBe(1)
  expect(shortfall(1_000_000n, 1_000_001n) + 0).toBe(0)
  expect(shortfall(10_000n, 0n)).toBe(10_000)
})
