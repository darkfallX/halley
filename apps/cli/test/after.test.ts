import { expect, it } from 'vitest'
import { minutesLater, readRefused, sameSize } from '../src/after.ts'

const refused = await readRefused()

it('finds a larger payment after each refused swap, at a price that Halley says yes to', () => {
  expect(refused).toHaveLength(6)
  for (const s of refused) {
    expect(BigInt(s.got) < BigInt(s.least)).toBe(true)
    expect(BigInt(s.later.paid) >= BigInt(s.paid)).toBe(true)
    expect(sameSize(s) >= BigInt(s.least)).toBe(true)
    expect(minutesLater(s)).toBeGreaterThan(0)
  }
})
it('adds up what the six would have got more, and how long it took', () => {
  const more = refused.reduce((sum, s) => sum + sameSize(s) - BigInt(s.got), 0n)
  expect((Number(more) / 1e7).toFixed(2)).toBe('14.57')
  expect(refused.map(s => Math.round(minutesLater(s)))).toEqual([63, 39, 240, 14, 20, 10])
})
