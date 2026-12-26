import type { CapacityCandidate, Trip } from '@orbit/sdk'
import { describe, expect, it } from 'vitest'
import {
  type Candidate,
  DEPTH_V1,
  findLimit,
  GRID,
  type Judge,
  labCandidates,
  labJudge,
  measure,
  NoAnswer,
  type Quote,
  rank,
  SaidNo,
  type StopPlan,
  trip,
  UNIT,
  type Verdict,
  verdict,
} from '../src/index.ts'

const even: Judge = { fair: (_from, _to, amount) => amount, stopLossBps: 300, tripLossBps: 500 }
const stop = (quote: StopPlan['quote'], from = 'a', to = 'b', venue = 'V'): StopPlan => ({ venue, from, to, basis: 'quoted', quote })
const pays = (received: bigint, more: Partial<Quote> = {}) => stop(() => ({ received, via: [], ...more }))
const one = (plan: StopPlan, judge = even, amount = 10_000n) => trip([plan], amount, judge)

describe('one stop', () => {
  it('may lose exactly the limit, and not a hundredth of a percent more', async () => {
    expect(await one(pays(9_700n))).toMatchObject({
      state: 'healthy',
      returned: '9700',
      lossBps: 300,
      reason: null,
      why: null,
      stoppedAt: null,
    })
    expect(await one(pays(9_699n))).toMatchObject({
      state: 'unsafe_under_policy',
      returned: null,
      lossBps: null,
      stoppedAt: 'V',
      reason: 'below_floor',
      why: 'it would lose 3.01%',
    })
  })
  it('that pays far too much is as suspicious as one that pays too little', async () => {
    expect((await one(pays(10_300n))).state).toBe('healthy')
    expect(await one(pays(10_301n))).toMatchObject({
      state: 'unsafe_under_policy',
      reason: 'too_good',
      why: 'it offers 3.01% more than is fair, which is suspicious',
    })
  })
  it('may lose nothing at all when the limit is zero', async () => {
    expect(await one(pays(9_999n), { ...even, stopLossBps: 0 })).toMatchObject({ reason: 'below_floor', why: 'it would lose 0.01%' })
    expect((await one(pays(10_000n), { ...even, stopLossBps: 0 })).state).toBe('healthy')
  })
  it('is judged by the price from what goes in to what comes out', async () => {
    const asked: unknown[] = []
    await one(pays(1n), { ...even, fair: (...question) => (asked.push(question), 1n) })
    expect(asked).not.toEqual([])
    for (const question of asked) expect(question).toEqual(['a', 'b', 10_000n])
  })
  it('that pays nothing is not safe, whatever the price is', async () => {
    const wide = { ...even, stopLossBps: 10_000, tripLossBps: 10_000 }
    expect(await one(pays(0n), wide)).toMatchObject({ reason: 'below_floor', why: 'it would pay back nothing' })
    expect((await one(pays(1n), wide)).state).toBe('healthy')
  })
  it('without a price is unknown, which is not the fault of the market', async () => {
    for (const [fair, why] of [
      [null, 'no agreed price for a in b'],
      [0n, 'the amount is too small to judge'],
    ] as const) {
      const answer = await one(pays(9n), { ...even, fair: () => fair })
      expect(answer).toMatchObject({ state: 'unknown', reason: 'no_price', why })
      expect(answer.stops[0]).toMatchObject({ fault: 'prices', received: '9', fair: null })
    }
    expect((await one(pays(1n), { ...even, fair: () => 1n })).state).toBe('healthy')
  })
  it('that said no is the fault of the market, and one that did not answer is ours', async () => {
    const no = await one(
      stop(() => {
        throw new SaidNo('closed today')
      }),
    )
    expect(no).toMatchObject({ state: 'unavailable', reason: 'refused', why: 'closed today' })
    expect(no.stops[0]!.fault).toBe('market')
    const silent = await one(
      stop(() => {
        throw new NoAnswer('offline')
      }),
    )
    expect(silent).toMatchObject({ state: 'unknown', reason: 'no_answer', why: 'offline' })
    expect(silent.stops[0]!.fault).toBe('ours')
  })
  it('keeps the numbers it was judged by', async () => {
    const answer = await one(pays(9_900n, { via: ['a pool'] }))
    expect(answer.stops[0]).toEqual({
      venue: 'V',
      from: 'a',
      to: 'b',
      basis: 'quoted',
      paid: '10000',
      received: '9900',
      fair: '10000',
      lossBps: 100,
      via: ['a pool'],
      state: 'healthy',
      fault: null,
      reason: null,
      why: null,
    })
  })
})

describe('a whole trip', () => {
  it('carries what arrived to the next stop, and remembers what was used', async () => {
    const seen: [bigint, number][] = []
    const half = (venue: string, from: string, to: string) =>
      stop(
        (amount, used) => {
          seen.push([amount, used.size])
          used.add(venue)
          return { received: amount - 100n, via: [] }
        },
        from,
        to,
        venue,
      )
    const there = await trip([half('1', 'a', 'b'), half('2', 'b', 'a')], 10_000n, even)
    expect(there).toMatchObject({ amount: '10000', returned: '9800', lossBps: 200, state: 'healthy' })
    expect(seen).toEqual([
      [10_000n, 0],
      [9_900n, 1],
    ])
  })
  it('passes a warning on without stopping', async () => {
    const shaky = stop(a => ({ received: a, via: [], warning: 'the pool is nearly empty' }), 'a', 'b')
    const answer = await trip([shaky, stop(a => ({ received: a, via: [] }), 'b', 'a')], 100n, even)
    expect(answer).toMatchObject({ state: 'degraded', returned: '100', why: 'the pool is nearly empty', reason: null })
    expect(answer.stops.map(s => s.fault)).toEqual(['market', null])
  })
  it('may lose exactly its own limit, and a coin is worth itself whatever its price', async () => {
    const wrongPrice: Judge = { fair: () => 1_000_000n, stopLossBps: 1_000_000, tripLossBps: 500 }
    const round = (last: bigint) => trip([pays(999_000n), stop(() => ({ received: last, via: [] }), 'b', 'a')], 10_000n, wrongPrice)
    expect((await round(9_500n)).state).toBe('healthy')
    expect(await round(9_499n)).toMatchObject({
      state: 'unsafe_under_policy',
      reason: 'whole_trip',
      why: 'the whole trip would lose 5.01%',
      returned: '9499',
      stoppedAt: null,
    })
  })
})

it('counts only a clear yes as a pass, and only a clear no as a fail', () => {
  const states: [Trip['state'], Verdict][] = [
    ['healthy', 'pass'],
    ['degraded', 'pass'],
    ['unknown', 'unknown'],
    ['stale', 'unknown'],
    ['unavailable', 'fail'],
    ['unsafe_under_policy', 'fail'],
  ]
  for (const [state, expected] of states) expect(verdict({ state } as Trip), state).toBe(expected)
})

describe('looking for the limit', () => {
  const search = (passes: (n: number) => Verdict, more = {}) => {
    const asked: number[] = []
    const probe = async (a: bigint) => {
      asked.push(Number(a))
      return { verdict: passes(Number(a)) }
    }
    return findLimit({ probe, grid: [1n, 100n], closeEnough: () => false, maxProbes: 500, ...more }).then(found => ({ ...found, asked }))
  }
  it('asks each amount once, never zero, and never more often than allowed', async () => {
    const found = await search(n => (n <= 50 ? 'pass' : 'fail'), { grid: [0n, -1n, 1n, 1n, 100n] })
    expect(found.asked).toEqual([...new Set(found.asked)])
    expect(Math.min(...found.asked)).toBe(1)
    expect(found).toMatchObject({ largestPassing: 50n, firstFailing: 51n, probes: found.asked.length })
    expect((await search(n => (n <= 50 ? 'pass' : 'fail'), { maxProbes: 1 })).asked).toEqual([1])
    expect(found.points.map(p => p.amount)).toEqual(found.points.map(p => p.amount).toSorted((a, b) => Number(a - b)))
  })
  it('stops as soon as it is close enough, from either side', async () => {
    const gaps: [number, number][] = []
    const closeEnough = (pass: bigint, fail: bigint) => {
      gaps.push([Number(pass), Number(fail)])
      return true
    }
    expect((await search(n => (n <= 50 ? 'pass' : 'fail'), { closeEnough })).asked).toEqual([1, 100])
    expect((await search(n => (n > 50 ? 'pass' : 'fail'), { closeEnough })).asked).toEqual([1, 100])
    expect(gaps).toEqual([
      [1, 100],
      [100, 1],
    ])
  })
  it('does not go looking next to an answer that is missing', async () => {
    expect((await search(n => (n === 1 ? 'unknown' : 'pass'))).asked).toEqual([1, 100])
    expect((await search(n => (n === 1 ? 'pass' : 'unknown'))).asked).toEqual([1, 100])
    expect(await search(n => (n === 1 ? 'unknown' : 'pass'))).toMatchObject({ unsure: false, largestPassing: 100n })
  })
  it('splits a gap evenly when it may ask several at once', async () => {
    const found = await search(n => (n <= 50 ? 'pass' : 'fail'), { grid: [10n, 60n], width: 4, maxProbes: 6 })
    expect(found.asked).toEqual([10, 60, 20, 30, 40, 50])
  })
  it('looks at every amount just above the edge, because rounding can flip the answer', async () => {
    const flips = (n: number): Verdict => (n <= 50 || n === 52 ? 'pass' : 'fail')
    const found = await search(flips, { edge: 2 })
    expect(found).toMatchObject({
      largestPassing: 52n,
      passing: [
        { from: 1n, to: 50n },
        { from: 52n, to: 52n },
      ],
    })
    expect((await search(flips, { edge: 1 })).largestPassing).toBe(50n)
    expect((await search(() => 'pass', { edge: 3 })).asked).toEqual([1, 100]) // nothing failed, so there is no edge
    expect((await search(() => 'fail', { edge: 3 })).asked).toEqual([1, 100])
  })
})

describe('the answer about one way', () => {
  const way = (quote: StopPlan['quote'], oneFormula = false): Candidate => ({ id: 'x', name: 'The x', oneFormula, stops: [stop(quote)] })
  const fairUpTo = (most: bigint) => way(a => ({ received: a <= most ? a : a / 2n, via: [] }))

  it('says what stopped it, and keeps what the caller asked for apart', async () => {
    const answer = await measure(fairUpTo(5n * UNIT), even, { amount: 7n * UNIT })
    expect(answer).toMatchObject({ id: 'x', name: 'The x', certainty: 'sampled', toReceive: null, checks: [] })
    expect(answer.limitedBy).toMatchObject({ venue: 'V', reason: 'below_floor', why: 'it would lose 50.00%' })
    // What it would have paid is still shown, because there was only one stop.
    expect(answer.asked).toMatchObject({ amount: String(7n * UNIT), verdict: 'fail', returned: null, priceImpactBps: 5_000 })
    expect((await measure(fairUpTo(5n * UNIT), even, {})).asked).toBeNull()
    expect(answer.points.map(p => p.amount)).toContain(String(7n * UNIT))
  })
  it('takes the minimum you ask for seriously, to the last unit', async () => {
    const ask = (atLeast: bigint) => measure(fairUpTo(5n * UNIT), even, { amount: UNIT, atLeast }).then(a => a.asked)
    expect(await ask(UNIT)).toMatchObject({ verdict: 'pass', reason: null })
    expect(await ask(UNIT + 1n)).toMatchObject({
      verdict: 'fail',
      reason: 'below_minimum',
      why: 'it would bring back less than the minimum you asked for',
    })
    // It already failed for a better reason.
    const worse = await measure(fairUpTo(1n), even, { amount: UNIT, atLeast: UNIT })
    expect(worse.asked).toMatchObject({ verdict: 'fail', reason: 'below_floor' })
  })
  it('shows the usual amounts, the edge and the one you asked for, not the hundreds it tried', async () => {
    const [a] = await Promise.all(labCandidates(DEPTH_V1, 'ODUSD', 'ODEUR').map(c => measure(c, labJudge(DEPTH_V1), { amount: 3n * UNIT })))
    const edge = [a!.largestPassing!, a!.firstFailing!]
    expect(new Set(a!.points.map(p => p.amount))).toEqual(new Set([...GRID.map(String), String(3n * UNIT), ...edge]))
    expect(GRID.map(g => g / UNIT)).toEqual([1n, 10n, 100n, 1_000n, 10_000n, 100_000n, 1_000_000n])
  })
  it('is exact when everything passes with one formula, and never when an answer is missing', async () => {
    expect(
      await measure(
        way(a => ({ received: a, via: [] }), true),
        even,
        {},
      ),
    ).toMatchObject({
      certainty: 'exact',
      firstFailing: null,
      limitedBy: null,
      largestPassing: String(GRID.at(-1)),
    })
    const silent = way(a => {
      if (a > UNIT) throw new NoAnswer('offline')
      return { received: a, via: [] }
    }, true)
    expect((await measure(silent, even, {})).certainty).toBe('incomplete')
    expect(
      await measure(
        way(() => ({ received: 0n, via: [] }), true),
        even,
        {},
      ),
    ).toMatchObject({ certainty: 'exact', largestPassing: null, passing: [] })
  })
  it('is only ever sampled when there is no single formula, even if everything passes', async () => {
    const answer = await measure(
      way(a => ({ received: a, via: [] })),
      even,
      {},
    )
    expect(answer).toMatchObject({ certainty: 'sampled', firstFailing: null })
  })
  /** Every amount that a way is asked for, in order, after the usual ones. */
  const asks = async (passes: (a: bigint) => boolean, amount?: bigint, oneFormula = false) => {
    const asked: bigint[] = []
    const c = way(a => (asked.push(a), { received: passes(a) ? a : 1n, via: [] }), oneFormula)
    await measure(c, even, { amount })
    return asked.slice(GRID.length + (amount ? 1 : 0))
  }
  it('stops looking at a gap of exactly 2%, from either side', async () => {
    const between = (list: bigint[], from: bigint, to: bigint) => list.filter(a => a > from && a < to)
    const [low, high] = [UNIT, (UNIT * 102n) / 100n]
    expect(between(await asks(a => a <= low, high), low, high)).toEqual([])
    expect(between(await asks(a => a <= low, high + 1n), low, high + 1n)).not.toEqual([])
    expect(await asks(a => a >= high, high)).toEqual([])
  })
  it('asks a real market four at a time and 28 times at most, and a formula one at a time', async () => {
    const upToOne = (a: bigint) => a <= UNIT
    expect((await asks(upToOne)).slice(0, 4)).toEqual([28n, 46n, 64n, 82n].map(n => (n * UNIT) / 10n))
    expect((await asks(upToOne, undefined, true)).slice(0, 2)).toEqual([(55n * UNIT) / 10n, (325n * UNIT) / 100n])
    let turn = 0
    expect(await asks(() => ++turn % 2 === 0)).toHaveLength(28 - GRID.length)
  })
  it('looks exactly 512 units past the edge of a formula', async () => {
    const flips = (by: bigint) =>
      measure(
        way(a => ({ received: a <= 5n * UNIT || a === 5n * UNIT + by ? a : 1n, via: [] }), true),
        even,
        {},
      )
    expect(await flips(512n)).toMatchObject({ largestPassing: String(5n * UNIT + 512n), passing: [{ from: String(UNIT) }] })
    expect((await flips(513n)).largestPassing).toBe(String(5n * UNIT))
  })
  it('calls small flips at the edge one range, and a real gap two', async () => {
    const holes = (...bad: bigint[]) => way(a => ({ received: bad.includes(a) || a > 5n * UNIT + 600n ? 1n : a, via: [] }), true)
    const near = await measure(holes(5n * UNIT, 5n * UNIT + 1n), even, { amount: 5n * UNIT })
    expect(near.passing).toHaveLength(1)
    const apart = await measure(
      way(a => ({ received: a < 2n * UNIT || (a > 20n * UNIT && a < 200n * UNIT) ? a : 1n, via: [] }), true),
      even,
      {},
    )
    expect(apart.passing).toHaveLength(2)
  })
})

describe('how much to send so that enough arrives', () => {
  const need = (send: bigint | Error, more: StopPlan[] = [], judge = even) => {
    const back = async () => {
      if (send instanceof Error) throw send
      return send
    }
    const c: Candidate = { id: 'x', name: 'x', oneFormula: true, stops: [{ ...pays(1n), need: back }, ...more] }
    return measure(c, judge, { receive: 9_700n }).then(a => a.toReceive)
  }
  it('is a yes up to the limit, and a no beyond it', async () => {
    expect(await need(10_000n)).toEqual({ wanted: '9700', send: '10000', lossBps: 300, verdict: 'pass', why: null })
    expect(await need(10_001n)).toEqual({
      wanted: '9700',
      send: '10001',
      lossBps: 301,
      verdict: 'fail',
      why: 'it would cost far more than is fair',
    })
    expect((await need(1_000n))!.verdict).toBe('fail') // far too good
  })
  it('is unknown when we could not find out, and a no only when they said no', async () => {
    expect(await need(new SaidNo('empty', 'no_depth'))).toEqual({
      wanted: '9700',
      send: null,
      lossBps: null,
      verdict: 'fail',
      why: 'empty',
    })
    expect(await need(new NoAnswer('offline'))).toMatchObject({ send: null, verdict: 'unknown', why: 'offline' })
    expect(await need(10_000n, [], { ...even, fair: () => null })).toMatchObject({
      send: '10000',
      verdict: 'unknown',
      why: 'no agreed price',
    })
    expect(await need(10_000n, [pays(1n)])).toMatchObject({ verdict: 'unknown', why: 'this only works for a single trade' })
    await expect(need(new TypeError('our own mistake'))).rejects.toThrow('our own mistake')
  })
  it('respects what the pool holds and what the guard allows', async () => {
    const [a] = labCandidates({ ...DEPTH_V1, maxAmount: { ODUSD: 20n * UNIT, ODEUR: 1n } }, 'ODUSD', 'ODEUR')
    const back = a!.stops[0]!.need!
    const why = (wanted: bigint) => {
      try {
        return String(back(wanted))
      } catch (e) {
        return `${(e as SaidNo).reason}: ${(e as Error).message}`
      }
    }
    expect(why(100_000n * UNIT)).toBe('no_depth: the pool does not hold that much')
    expect(why(50n * UNIT)).toBe('too_large: it is above the most the guard allows in one trade')
    expect(BigInt(why(10n * UNIT))).toBeGreaterThan(10n * UNIT)
    const most = 20n * UNIT
    expect(a!.stops[0]!.quote(most, new Set())).toMatchObject({ via: [] })
    expect(() => a!.stops[0]!.quote(most + 1n, new Set())).toThrow('above the most the guard allows')
    const send = BigInt(why(10n * UNIT))
    const [exact] = labCandidates({ ...DEPTH_V1, maxAmount: { ODUSD: send, ODEUR: 1n } }, 'ODUSD', 'ODEUR')
    expect(exact!.stops[0]!.need!(10n * UNIT)).toBe(send)
  })
})

describe('the best way', () => {
  const c = (id: string, more: Partial<CapacityCandidate>) =>
    ({ id, largestPassing: null, asked: null, toReceive: null, ...more }) as CapacityCandidate
  const order = (list: CapacityCandidate[], q = {}) => {
    const { candidates, best } = rank(list, q)
    return [candidates.map(x => x.id).join(''), best]
  }
  it('brings back most, or costs least, or carries most, depending on the question', () => {
    const asked = (returned: string, v: Verdict = 'pass') => ({ asked: { verdict: v, returned } }) as Partial<CapacityCandidate>
    expect(order([c('a', asked('5')), c('b', asked('7')), c('c', asked('9', 'fail'))], { amount: 1n })).toEqual(['bac', 'b'])
    const send = (amount: string, v: Verdict = 'pass') => ({ toReceive: { verdict: v, send: amount } }) as Partial<CapacityCandidate>
    expect(order([c('a', send('7')), c('b', send('5')), c('c', send('1', 'fail'))], { receive: 1n })).toEqual(['bac', 'b'])
    expect(order([c('a', {}), c('b', { largestPassing: '5' }), c('c', { largestPassing: '7' })])).toEqual(['cba', 'c'])
  })
  it('is nobody when nothing is safe', () => {
    expect(order([c('a', {}), c('b', {})])).toEqual(['ab', null])
    expect(order([c('a', { largestPassing: '0' })])).toEqual(['a', 'a'])
    expect(order([])).toEqual(['', null])
  })
})

it('names each test pool, and knows which pairs it has', () => {
  const ways = (from: string, to: string) =>
    labCandidates(DEPTH_V1, from, to).map(c => [c.id, c.stops.map(s => `${s.venue}: ${s.from}>${s.to}`)])
  expect(ways('ODUSD', 'ODEUR')).toEqual([
    ['A', ['Pool A: ODUSD>ODEUR']],
    ['B', ['Pool B: ODUSD>ODEUR']],
  ])
  expect(ways('ODEUR', 'ODUSD')).toEqual([['C', ['Pool C: ODEUR>ODUSD']]])
  expect(ways('ODUSD', 'ODUSD')).toEqual([
    ['A>C', ['Pool A: ODUSD>ODEUR', 'Pool C: ODEUR>ODUSD']],
    ['B>C', ['Pool B: ODUSD>ODEUR', 'Pool C: ODEUR>ODUSD']],
  ])
  expect([ways('ODEUR', 'ODEUR'), ways('ODUSD', 'x'), ways('x', 'ODUSD')]).toEqual([[], [], []])
})

it('knows which side of a pool is which', async () => {
  const s = {
    ...DEPTH_V1,
    feeBps: 0n,
    pools: { ...DEPTH_V1.pools, A: [100n, 300n] as [bigint, bigint], C: [100n, 300n] as [bigint, bigint] },
  }
  const [out] = labCandidates(s, 'ODUSD', 'ODEUR')
  const [home] = labCandidates(s, 'ODEUR', 'ODUSD')
  expect([await out!.stops[0]!.quote(100n, new Set()), await home!.stops[0]!.quote(100n, new Set())]).toEqual([
    { received: 150n, via: [] },
    { received: 25n, via: [] },
  ])
})

it('starts every test case from the same limits', () => {
  const { stopLossBps, tripLossBps, maxAmount } = DEPTH_V1
  expect({ stopLossBps, tripLossBps, maxAmount }).toEqual({
    stopLossBps: 300,
    tripLossBps: 500,
    maxAmount: { ODUSD: 2_000_000_000_000n, ODEUR: 2_000_000_000_000n },
  })
})

it('turns a price around for the way home, and rounds it like the guard', () => {
  const { fair } = labJudge({ ...DEPTH_V1, price: 2n * UNIT })
  expect([fair('ODUSD', 'ODEUR', 5n), fair('ODEUR', 'ODUSD', 5n)]).toEqual([10n, 3n])
})
