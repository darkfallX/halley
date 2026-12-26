import { describe, expect, it } from 'vitest'
import {
  type Fact,
  NAMES,
  Playback,
  SPECS,
  carelessDollar,
  endOf,
  judgeAll,
  load,
  replay,
  rulesFor,
  scenarios,
  seal,
  startOf,
  TINY_TRADE,
  twice,
  withoutTrades,
} from '../src/index.ts'

const [february, august, calmFebruary, calmAugust] = await Promise.all([
  load('february'),
  load('august'),
  load('february-ordinary'),
  load('august-ordinary'),
])
const time = (text: string) => Date.parse(`${text}Z`) / 1_000

describe('February, from the original ledgers', () => {
  const { data } = february
  it('holds the known facts', () => {
    const odd = data.facts.filter(f => f.kind === 'trade' && BigInt(f.paid) > 50n * BigInt(f.amount))
    expect(odd).toMatchObject([{ ledger: 61_340_263, amount: '501003', paid: '53475699', at: time('2026-02-22T00:10:21') }])
    expect(data.facts.filter(f => f.kind === 'feed' && f.price.startsWith('106737')).map(f => [f.ledger, f.at])).toEqual([
      [61_340_315, time('2026-02-22T00:15:22')],
      [61_340_367, time('2026-02-22T00:20:27')],
    ])
    expect(data.losses.map(l => [l.ledger, l.usdc, l.xlm])).toEqual([
      [61_340_371, '140000000000', '0'],
      [61_340_384, '10001967040837', '0'],
      [61_340_408, '0', '612492783064502'],
    ])
  })

  it('a dollar spent while the normal sellers were gone would have come home as about a cent', () => {
    const at = (t: string) => carelessDollar(data, time(`2026-02-22T${t}`))
    expect(Number(at('00:10:08')!.home) / 1e7).toBeGreaterThan(0.99)
    for (const t of ['00:10:09', '00:10:30', '00:11:27']) expect(Number(at(t)!.home) / 1e7, t).toBeCloseTo(0.0099, 3)
    expect(Number(at('00:11:28')!.home) / 1e7).toBeGreaterThan(0.99)
  })

  it('our two rules would have refused at all three loans, and the common ones would not', async () => {
    const { rules, firstLoss } = await replay(february)
    const of = (id: string) => rules.find(r => r.id === id)!
    expect(firstLoss).toBe(time('2026-02-22T00:20:50'))
    expect([of('trust').atLosses.allowed, of('twice').atLosses.allowed]).toEqual([3, 3])
    expect([of('sources').atLosses.refused, of('lap').atLosses.refused]).toEqual([3, 3])
    expect(of('lap').firstAlarm!.beforeFirstLoss).toBeGreaterThan(600)
  })

  it("what we assumed about the pool's own rule does not decide the result", async () => {
    for (const bps of [100, 1_000, 5_000]) {
      const stretches = await judgeAll(data, twice(bps), 0)
      expect(data.losses.map(l => stretches.find(s => s.from < l.at && l.at <= s.to)!.state)).toEqual(['ok', 'ok', 'ok'])
    }
  })
})

it('without one tiny trade, two sources would have let the first loan through, and only the dollar lap refuses all three', async () => {
  const fork = withoutTrades(february, TINY_TRADE)
  expect(fork.parent).toBe(february.digest)
  expect(fork.digest).not.toBe(february.digest)
  expect(february.data.facts.length - fork.data.facts.length).toBe(1)
  const { rules } = await replay(fork)
  expect(rules.find(r => r.id === 'sources')!.atLosses).toEqual({ refused: 2, allowed: 1, unsure: 0 })
  expect(rules.find(r => r.id === 'lap')!.atLosses).toEqual({ refused: 3, allowed: 0, unsure: 0 })
})

describe('August, from the original ledgers', () => {
  const { data } = august
  it('holds the known facts', () => {
    expect(data.losses[0]).toMatchObject({ ledger: 64_112_340, at: time('2026-08-25T03:51:02'), usdc: '463722449406' })
    expect(data.losses).toHaveLength(391)
    expect(data.facts.filter(f => f.kind === 'pool')[0]).toMatchObject({
      ledger: 64_112_340,
      usdc: '7318587067844',
      coin: '738813768735538',
    })
  })
  it('nothing warned before the first loss', async () => {
    const { rules } = await replay(august)
    for (const r of rules) if (r.firstAlarm) expect(r.firstAlarm.beforeFirstLoss, r.id).toBeLessThan(0)
    const ours = rules.find(r => r.id === 'sources')!
    expect(ours.firstAlarm!.beforeFirstLoss).toBeGreaterThan(-60)
    expect(Number(ours.lost.usdcAfterAlarm) / Number(ours.lost.usdc)).toBeGreaterThan(0.9)
  })
})

describe('what we did not see', () => {
  const { data } = august
  const held = new Set(data.ledgers.map(l => l[0]))
  it('is forgotten at the first ledger we do not hold, not carried forward', () => {
    const player = new Playback(data, 0)
    for (const [ledger, closed] of data.ledgers)
      if (!held.has(ledger + 1) && closed < endOf(data)) expect(player.seek(closed + 1).pool, String(ledger)).toBeNull()
  })
  it('is never filled in from before a gap', () => {
    // Trades never touch the number of shares, so after a gap it must be missing until a transaction shows it.
    const afterGap = data.facts.filter(
      (f, i) => f.kind === 'pool' && !held.has(f.ledger - 1) && data.facts.findIndex(x => x.kind === 'pool' && x.ledger === f.ledger) === i,
    )
    expect(afterGap.length).toBeGreaterThan(100)
    expect(afterGap.some(f => f.kind === 'pool' && f.shares === null)).toBe(true)
  })
})

describe('nothing is known early', () => {
  it('a fact from the future changes nothing that was known, or said, before it', async () => {
    for (const { data } of [february, august]) {
      const cuts = Array.from({ length: 12 }, (_, i) => data.facts[Math.floor((data.facts.length * i) / 12)]!.at)
      for (const cut of cuts) {
        const facts = data.facts.map(
          (f): Fact =>
            f.at <= cut
              ? f
              : f.kind === 'trade'
                ? { ...f, paid: '1' }
                : f.kind === 'feed'
                  ? { ...f, price: '1' }
                  : f.kind === 'pool'
                    ? { ...f, usdc: '1' }
                    : f.kind === 'stable'
                      ? { ...f, books: f.books.map(() => '1') }
                      : f.kind === 'swap'
                        ? { ...f, got: '1' }
                        : { ...f, amount: '0' },
        )
        const [real, lied] = [new Playback(data).seek(cut), new Playback({ ...data, facts }).seek(cut)]
        expect(lied, String(cut)).toEqual(real)
        for (const r of rulesFor(data)) expect(await r.judge(lied)).toEqual(await r.judge(real))
      }
    }
  })
  it('news takes time to arrive', () => {
    const at = time('2026-02-22T00:10:21')
    expect(new Playback(february.data, 5).seek(at + 4).trade!.ledger).toBeLessThan(61_340_263)
    expect(new Playback(february.data, 5).seek(at + 5).trade!.ledger).toBe(61_340_263)
  })
  it('the losses are never among the facts', () => {
    for (const { data } of [february, august])
      expect(data.facts.some(f => 'what' in f || !['trade', 'offer', 'feed', 'pool'].includes(f.kind))).toBe(false)
  })
})

describe('the clock', () => {
  it('jumping back and forth ends up exactly where playing through does', () => {
    const [a, b] = [new Playback(february.data), new Playback(february.data)]
    const target = time('2026-02-22T00:15:30')
    while (a.world.now < target) a.step()
    b.seek(endOf(february.data))
    b.seek(startOf(february.data))
    expect(b.seek(a.world.now)).toEqual(a.world)
  })
  it('plays in order at any speed', async () => {
    const waits: number[] = []
    const player = new Playback(february.data)
    const seen: number[] = []
    for await (const w of player.play(60, async ms => void waits.push(ms))) seen.push(w.now)
    expect(seen).toEqual(seen.toSorted((x, y) => x - y))
    expect(waits.reduce((x, y) => x + y, 0)).toBeCloseTo(((seen.at(-1)! - startOf(february.data)) * 1_000) / 60, 0)
  })
  it('the same record always gives the same answer', async () => {
    expect((await replay(february)).digest).toBe((await replay(february)).digest)
  })
})

it('on ordinary days our two-source rule is almost always quiet for USTRY', async () => {
  const { rules } = await replay(calmFebruary)
  const incident = [time('2026-02-22T00:10:00'), time('2026-02-22T00:31:00')]
  const alarms = rules
    .find(r => r.id === 'sources')!
    .stretches.filter(s => s.state === 'alarm' && (s.to < incident[0]! || s.from > incident[1]!))
  expect(alarms.map(a => a.to - a.from)).toEqual([12]) // one real 6% wobble that lasted 12 seconds
  expect(calmAugust.data.losses).toEqual([])
})

it('a record is judged only by rules that were made for it', () => {
  expect(rulesFor(calmAugust.data).map(r => r.id)).toEqual(['trust', 'sources', 'lap', 'shares'])
  expect(rulesFor(calmFebruary.data).map(r => r.id)).toEqual(['trust', 'twice', 'sources'])
  for (const name of ['march', 'constructor']) expect(() => rulesFor({ name, facts: [] })).toThrow(`no rules for "${name}"`)
})

it('a record is read only through marks that were made for it', () => {
  const all = NAMES.map(name => ({ month: name.split('-')[0], marks: SPECS[name].marks }))
  for (const a of all) for (const b of all) expect(a.marks === b.marks, `${a.month} and ${b.month}`).toBe(a.month === b.month)
})

it('a changed record is refused', async () => {
  const changed = structuredClone(february)
  changed.data.facts[0]!.at++
  expect(seal(changed.data).digest).not.toBe(changed.digest)
})

it('turns real moments into tests for our contracts, with prices from the record', () => {
  const cases = [...scenarios(february), ...scenarios(august)]
  expect(Object.fromEntries(cases.map(c => [c.id === 'normal' ? `${c.id} ${c.at}` : c.id, c.expected.code]))).toMatchObject({
    'empty-market': 14,
    'false-price': 13,
    'all-poisoned': 0,
    'first-wave-over': 14,
  })
  expect(cases.filter(c => c.id === 'normal').map(c => c.expected.code)).toEqual([0, 0])
  expect(cases.every(c => c.record === february.digest || c.record === august.digest)).toBe(true)
  expect(cases.filter(c => c.basis === 'what if').every(c => c.changed)).toBe(true)
})
