import { readFileSync } from 'node:fs'
import { xdr } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { type Dataset, Playback, type Stable, pays, ranOut } from '../src/index.ts'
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

describe('reading these pools from a ledger', () => {
  // Two real ledgers of that day, cut down to the one transaction in each that touched such a pool.
  const kept = JSON.parse(readFileSync(new URL('./ledgers.json', import.meta.url), 'utf8')) as Record<
    string,
    { ledger: number; at: number; kept: string[] }
  >
  const open = (ledger: number) => {
    const { at, kept: found } = kept[ledger]!
    return { ledger, at, hash: '', previous: '', file: '', transactions: found.map(t => xdr.TransactionResultMetaV1.fromXDR(t, 'base64')) }
  }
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
  it('calls a pool emptied only when one coin is gone and another is still there', () => {
    expect(ranOut(['5000000', '5000000'], ['5000001', '1'])).toBe(1)
    expect(ranOut(['5000000', '5000000'], ['5000001', '500'])).toBe(-1)
    expect(ranOut(['5000000', '5000000'], ['0', '0'])).toBe(-1)
    expect(ranOut(['0', '0'], ['0', '0'])).toBe(-1)
  })
})
