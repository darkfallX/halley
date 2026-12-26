import { describe, expect, it } from 'vitest'
import { type Dataset, Playback, type Stable, pays } from '../src/index.ts'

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
