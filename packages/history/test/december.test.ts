import { describe, expect, it } from 'vitest'
import { pays } from '../src/index.ts'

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
