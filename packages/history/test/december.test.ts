import { readFileSync } from 'node:fs'
import { sha256 } from '@orbit/domain'
import { StrKey, xdr } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import {
  type Dataset,
  EMPTIED,
  Playback,
  type Stable,
  judgeAll,
  kindOf,
  load,
  pays,
  ranDry,
  ranOut,
  replay,
  rulesFor,
  sameAsKnown,
} from '../src/index.ts'
import { December } from '../src/read.ts'

describe('the price formula for pools of equal coins', () => {
  it('gives what real swaps paid on 6 December, to the last digit', () => {
    const three = { books: ['2366414796', '14947048454', '249025822'], decimals: [7, 7, 7], fee: 1, a: '6750' }
    expect(pays(three, 0, 1, 17_634_429n)).toBe(17_754_925n)
    const bitcoin = { books: ['7703054397', '9307114535'], decimals: [8, 8], fee: 10, a: '1500' }
    expect(pays(bitcoin, 1, 0, 1_568n)).toBe(1_566n)
    const deep = { books: ['20840476676140', '8167222038562'], decimals: [7, 7], fee: 1, a: '1500' }
    expect(pays(deep, 0, 1, 151_206_268n)).toBe(151_056_845n)
  })
  it('pays the same for coins that count their units differently', () => {
    const [same, finer] = [
      { books: ['20000000000', '30000000000'], decimals: [7, 7], fee: 10, a: '1500' },
      { books: ['2000000000', '30000000000'], decimals: [6, 7], fee: 10, a: '1500' },
    ]
    expect(pays(finer, 0, 1, 1_000_000n)).toBe(pays(same, 0, 1, 10_000_000n))
    expect(pays(finer, 1, 0, 10_000_000n)).toBe(pays(same, 1, 0, 10_000_000n) / 10n)
  })
  it('pays nothing where nothing is left', () => {
    const pool = (left: string) => ({ books: ['250000000000', left], decimals: [7, 7], fee: 10, a: '1500' })
    expect(pays(pool('250000000000'), 0, 1, 10_000_000n)).toBeGreaterThan(9_900_000n)
    for (const left of ['0', '1']) for (const amount of [1n, 10_000_000n, 10n ** 13n]) expect(pays(pool(left), 0, 1, amount)).toBe(0n)
  })
})

const pool = (id: string, at: number, books: string[]): Stable => ({
  kind: 'stable',
  at,
  ledger: at,
  tx: '',
  pool: id,
  coins: ['a', 'b'],
  decimals: [7, 7],
  books,
  fee: 10,
  a: '1500',
  off: false,
})
const FULL = ['250000000000', '250000000000']
/** A made-up record with one ledger a second, in which only these changes happened. */
const madeUp = (opening: Stable[], facts: Stable[], missing: number[] = []): Dataset => ({
  schema: 1,
  name: 'december',
  title: 'made up',
  source: { archive: '', other: [], network: '' },
  coverage: { every: [], picked: null },
  notes: [],
  opening,
  facts,
  losses: [],
  ledgers: Array.from({ length: 20 }, (_, i): [number, number, string, string] => [i, i, '', '']).filter(l => !missing.includes(l[0])),
})

describe('many pools at once', () => {
  it('knows which pool ran dry, and does not count one that was empty before we looked', () => {
    const player = new Playback(madeUp([pool('A', 0, FULL), pool('B', 0, ['1', '6']), pool('C', 0, FULL)], [pool('A', 5, [FULL[0]!, '1'])]))
    expect([...player.seek(4).dry]).toEqual([])
    expect([...player.seek(5).dry]).toEqual(['A 1'])
    expect(player.world.stables.size).toBe(3)
  })
  it('forgets every pool after a ledger we do not hold, until it is seen again', () => {
    const empty = [FULL[0]!, '1']
    const player = new Playback(madeUp([pool('A', 0, FULL), pool('C', 0, FULL)], [pool('A', 5, empty), pool('A', 9, empty)], [7]))
    expect([...player.seek(6).stables.values()].every(p => p)).toBe(true)
    expect([[...player.seek(7).stables], [...player.world.dry]]).toEqual([
      [
        ['A', null],
        ['C', null],
      ],
      [],
    ])
    // It paid before the gap, so it must have run dry in it.
    expect([[...player.seek(9).dry], player.world.stables.get('C')]).toEqual([['A 1'], null])
  })
})

// Two real ledgers of that day, cut down to the one transaction in each that touched such a pool.
const kept = JSON.parse(readFileSync(new URL('./ledgers.json', import.meta.url), 'utf8')) as Record<
  string,
  { ledger: number; at: number; kept: string[] }
>
const open = (ledger: number) => {
  const { at, kept: found } = kept[ledger]!
  return { ledger, at, hash: '', previous: '', file: '', transactions: found.map(t => xdr.TransactionResultMetaV1.fromXDR(t, 'base64')) }
}

/** Gives a changed sample the fingerprint that the network would have given it. */
function signAgain({ txApplyProcessing: meta, result }: xdr.TransactionResultMetaV1) {
  const outcome = result.result.result
  const done = outcome.type === 'txFeeBumpInnerSuccess' ? outcome.innerResultPair.result.result : outcome
  const call = done.type === 'txSuccess' ? done.results[0] : null
  if (meta.type !== 'v4' || call?.type !== 'opInner' || call.tr.type !== 'invokeHostFunction') throw new Error('not the sample we expect')
  const said = { returnValue: meta.v4.sorobanMeta!.returnValue!, events: meta.v4.operations[0]!.events }
  const success = Buffer.from(sha256(new xdr.InvokeHostFunctionSuccessPreImage(said).toXDR()), 'hex')
  const answer = call.tr.invokeHostFunctionResult
  if (answer.type === 'invokeHostFunctionSuccess') answer.success.value.set(success)
}

describe('reading these pools from a ledger', () => {
  const read = (ledger: number, start: number) => new December(start).read(open(ledger))
  it('finds a swap, and what the pool held after it', () => {
    const { facts, opening, losses } = read(65_854_813, 65_854_809)
    expect(facts).toMatchObject([
      { kind: 'swap', from: 1, to: 0, paid: '1568', got: '1566' },
      { kind: 'stable', books: ['7703052831', '9307116102'], decimals: [8, 8], fee: 10, a: '1500', off: false },
    ])
    // Before it, the pool had last changed in the ledger just before the record begins.
    expect(opening).toMatchObject([{ kind: 'stable', ledger: 65_854_808, tx: '', books: ['7703054397', '9307114535'] }])
    expect(losses).toEqual([])
    expect(read(65_854_813, 65_854_808).opening).toEqual([])
  })
  it('sees swaps being switched off, although nothing a pool holds has changed', () => {
    const { facts, opening } = read(65_855_436, 65_854_809)
    expect(facts.map(f => f.kind === 'stable' && [f.off, f.books])).toEqual([
      [true, ['1', '6']],
      [true, ['4555085503', '39325434']],
      [true, ['254192189', '1740287710']],
    ])
    expect(opening.map(f => f.kind === 'stable' && [f.off, f.ledger])).toEqual([
      [false, 65_645_151],
      [false, 65_845_579],
      [false, 65_836_211],
    ])
  })
  it("refuses amounts that do not match the network's own record of the call", () => {
    const ledger = open(65_854_813)
    const { txApplyProcessing: meta } = ledger.transactions[0]!
    if (meta.type !== 'v4') throw new Error('not the sample we expect')
    // The same call with one announcement left out.
    meta.v4.operations[0]!.events.pop()
    expect(() => new December(65_854_809).read(ledger)).toThrow("does not match the network's record")
  })
  it('writes down what left a pool that has run out of a coin', () => {
    // Made up from the sample: the same pool under the name of one of the six, with one unit left of its second coin.
    const [bitcoin, sample] = [EMPTIED.find(p => p.name === 'yBTC/BTC')!, open(65_854_813)]
    const real = new December(65_854_809).read(sample).opening[0] as Stable
    const id = (contract: string) => Buffer.from(StrKey.decodeContract(contract)).toString('hex')
    const number = (n: bigint) => n.toString(16).padStart(32, '0')
    const changed = Buffer.from(sample.transactions[0]!.toXDR())
      .toString('hex')
      .replaceAll(id(real.pool), id(bitcoin.id))
      .replaceAll(number(9_307_116_102n), number(1n))
    const made = xdr.TransactionResultMetaV1.fromXDR(Buffer.from(changed, 'hex'))
    signAgain(made)
    const { facts, losses } = new December(65_854_809).read({ ...sample, transactions: [made] })
    expect(facts).toMatchObject([{ kind: 'stable', pool: bitcoin.id, books: ['7703052831', '1'] }])
    expect(losses).toMatchObject([
      {
        ledger: 65_854_813,
        what: 'left the yBTC/BTC pool',
        usdc: '0',
        emptied: { pool: bitcoin.id, name: 'yBTC/BTC', coin: 'BTC', decimals: 8, amount: '9307114534' },
      },
    ])
  })
  it('calls a pool emptied only when one coin is gone and another is still there', () => {
    expect(ranOut(['5000000', '5000000'], ['5000001', '1'])).toBe(1)
    expect(ranOut(['5000000', '5000000'], ['5000001', '500'])).toBe(-1)
    expect(ranOut(['5000000', '5000000'], ['0', '0'])).toBe(-1)
    expect(ranOut(['0', '0'], ['0', '0'])).toBe(-1)
  })
})

describe('6 December, from the original ledgers', async () => {
  const december = await load('december')
  const { data } = december
  const time = (text: string) => Date.parse(`2026-12-06T${text}Z`) / 1_000
  it('holds the six losses', () => {
    expect(data.losses.map(l => [l.at, l.emptied!.name, l.emptied!.coin, l.emptied!.amount])).toEqual([
      [time('12:42:20'), 'yUSDC/USDC', 'USDC', '253879768010'],
      [time('12:47:05'), 'yUSDT/USDC', 'USDC', '245463468951'],
      [time('12:47:15'), 'USDT0/yUSDT', 'USDT0', '259174662918'],
      [time('12:47:20'), 'yBTC/BTC', 'BTC', '30521658'],
      [time('12:47:25'), 'ySOL/SOL', 'SOL', '246181213235'],
      [time('12:47:35'), 'yETH/ETH', 'ETH', '10044761136812391151'],
    ])
  })
  it('the formula gives what every ordinary swap of that hour paid, to the last digit', () => {
    const now = new Map(data.opening.map(f => [f.kind === 'stable' && f.pool, f as Stable]))
    const swaps = data.facts.flatMap(f => {
      if (f.kind === 'stable') now.set(f.pool, f)
      return f.kind === 'swap' ? [[`${pays(now.get(f.pool)!, f.from, f.to, BigInt(f.paid))}`, f.got]] : []
    })
    expect(swaps).toHaveLength(252)
    expect(swaps.filter(([ours, theirs]) => ours !== theirs)).toEqual([])
  })
  it('our own question could not have saved any of the six, and only the rule made afterwards speaks for the other five', async () => {
    const { rules } = await replay(december)
    expect(rules.map(r => [r.id, r.origin, r.atLosses])).toEqual([
      ['lap', 'ours', { refused: 0, allowed: 0, unsure: 6 }],
      ['kind', 'afterwards', { refused: 5, allowed: 1, unsure: 0 }],
    ])
    for (const r of rules) expect(r.firstAlarm, r.id).toMatchObject({ at: time('12:42:25'), beforeFirstLoss: -5 })
  })
  it('news that comes too late does not count as a warning', async () => {
    const { rules } = await replay(december, { delay: 300 })
    const kind = rules.find(r => r.id === 'kind')!
    expect(kind.firstAlarm!.at).toBe(time('12:47:20'))
    // Only the last two were emptied after that. Without the delay this said five.
    expect(kind.atLosses).toEqual({ refused: 2, allowed: 4, unsure: 0 })
  })
  it('without a second price, a pool that still pays is never called fine', async () => {
    const [lap] = rulesFor(data)
    for (const s of await judgeAll(data, lap!, 0)) expect(s.state).toBe(s.from < time('12:42:20') ? 'cannot tell' : 'alarm')
  })
  it('says how much time was left, and what the pools held and would have paid', async () => {
    const kind = (await kindOf(data, 5))!
    expect(kind.known).toEqual({ at: time('12:42:25'), byOurs: time('12:44:24'), beforeSecond: 280, byOursBeforeSecond: 161 })
    expect(kind.off).toEqual({ from: time('13:21:55'), to: time('13:22:15'), pools: 51 })
    for (const e of kind.emptied) {
      expect(BigInt(e.held) - BigInt(e.left), e.name).toBe(1n)
      expect(e.back.before, e.name).toBeGreaterThanOrEqual(9_985)
      expect(e.back.after, e.name).toBe(0)
    }
    // Nothing had left the other five yet when the look that would have said stop began, at the latest.
    const world = new Playback(data).seek(kind.known.byOurs)
    for (const e of kind.emptied.slice(1)) {
      const { way } = EMPTIED.find(p => p.id === e.pool)!
      expect(world.stables.get(e.pool)!.books[way[1]], e.name).toBe(e.held)
    }
  })
  it('sees none of the 45 other pools run dry in that hour, and counts those that were short before it', async () => {
    expect((await kindOf(data, 5))!.others).toEqual({ pools: 45, falseAlarms: 0, emptyAllAlong: 7, quietByStart: 2 })
  })
  it('would have raised two false alarms if it had seen every pool pay before the record begins', async () => {
    const before = data.opening.map(f => (f.kind === 'stable' ? { ...f, books: f.books.map(() => '250000000000') } : f))
    const longer = { ...data, opening: [...before, ...data.opening] }
    expect((await kindOf(longer, 5))!.others).toEqual({ pools: 45, falseAlarms: 2, emptyAllAlong: 0, quietByStart: 0 })
    const kind = rulesFor(data).find(r => r.id === 'kind')!
    const says = async (d: Dataset) => (await kind.judge(new Playback(d).world)).state
    expect([await says(data), await says(longer)]).toEqual(['ok', 'alarm'])
  })
  it('a forged start is found out by the ledger in which the pool was next touched', () => {
    const ledger = open(65_855_436)
    const seen = new December(ledger.ledger).read(ledger).opening.filter(f => f.kind === 'stable')
    expect(seen.map(p => sameAsKnown(data, p))).toEqual([true, true, true])
    const opening = data.opening.map(f => (f.kind === 'stable' ? { ...f, fee: f.fee + 1 } : f))
    expect(seen.some(p => sameAsKnown({ ...data, opening }, p))).toBe(false)
  })
  it('knows nothing early', async () => {
    const cut = time('12:42:19')
    const facts = data.facts.map(f => (f.at > cut && f.kind === 'stable' ? { ...f, books: f.books.map(() => '1') } : f))
    const [real, lied] = [new Playback(data).seek(cut), new Playback({ ...data, facts }).seek(cut)]
    expect(lied).toEqual(real)
    for (const r of rulesFor(data)) expect(await r.judge(lied)).toEqual(await r.judge(real))
  })
})

describe("December's rules", () => {
  const [lap, kind] = rulesFor({ name: 'december', facts: [] })
  const [one, two] = EMPTIED as [(typeof EMPTIED)[number], (typeof EMPTIED)[number]]
  const world = (facts: Stable[], missing: number[] = []) =>
    new Playback(madeUp([pool(one.id, 0, FULL), pool(two.id, 0, FULL), pool('C', 0, FULL)], facts, missing)).seek(10)
  it('one empty pool says nothing about another until its whole kind is judged', async () => {
    const w = world([pool(one.id, 5, [FULL[0]!, '1'])])
    expect((await lap!.judge(w, one.id)).state).toBe('alarm')
    expect((await lap!.judge(w, two.id)).state).toBe('cannot tell')
    expect((await kind!.judge(w, two.id)).state).toBe('alarm')
  })
  it('a pool whose last owner leaves is no alarm for its kind', async () => {
    const w = world([pool('C', 5, ['0', '0'])])
    expect(ranDry(w)).toEqual([])
    expect((await kind!.judge(w)).state).toBe('ok')
  })
  it('a pool that is switched off does not bring a dollar home', async () => {
    expect((await lap!.judge(world([{ ...pool(two.id, 5, FULL), off: true }]), two.id)).state).toBe('alarm')
  })
  it('after a ledger we do not hold, both say that they cannot tell', async () => {
    const w = world([pool(one.id, 5, [FULL[0]!, '1'])], [7])
    expect([(await lap!.judge(w)).state, (await kind!.judge(w)).state]).toEqual(['cannot tell', 'cannot tell'])
  })
})
