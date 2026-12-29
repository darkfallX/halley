import { readFile } from 'node:fs/promises'
import { parseUnits } from '@orbit/domain'
import { A_LOSS, halleysMinimum, lowerOf } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { readRows } from '../src/two-prices.ts'

type Case = Record<'tx' | 'at' | 'from' | 'to' | 'paid' | 'got' | 'minimum' | 'least', string> & {
  lost: boolean
  pool: { in: string; out: string }
  price: { from: string; to: string }
}
type Sent = { tx: string; ended: string; arrived: string }
const read = async <T>(file: string) => (JSON.parse(await readFile(file, 'utf8')) as { swaps: T[] }).swaps
const real = await read<Case>('datasets/thirty-swaps.json')
const again = await read<{
  real: string
  lost: boolean
  asItWas: Sent | null
  raised: Sent & { least: string }
  now: Sent & { least: string }
}>('evidence/swaps/thirty.json')

/** Soroswap keeps 0.3%, rounded up, and pays by x times y. */
function pays({ paid, pool }: Case) {
  const fee = (BigInt(paid) * 3n + 999n) / 1_000n
  const into = BigInt(paid) - fee
  return (into * BigInt(pool.out)) / (BigInt(pool.in) + into)
}

it("holds thirty real swaps that Soroswap's own formula pays to the last digit", () => {
  expect(real).toHaveLength(30)
  expect(new Set(real.map(s => s.tx)).size).toBe(30)
  expect(real.filter(s => s.lost)).toHaveLength(15)
  for (const s of real) {
    expect(pays(s), s.tx).toBe(BigInt(s.got))
    expect(BigInt(s.got) >= BigInt(s.minimum), s.tx).toBe(true)
  }
})
it('takes the fair ones with the lowest numbers, so that nobody could choose them', () => {
  const fair = real.filter(s => !s.lost).map(s => s.tx)
  expect(fair).toEqual([...fair].sort())
  expect(fair.at(-1)! < '04').toBe(true)
})
it('asks for what the money was worth before the swap, less half a percent', () => {
  for (const s of real) {
    const worth = (BigInt(s.paid) * BigInt(s.price.from)) / BigInt(s.price.to)
    expect(BigInt(s.least), s.tx).toBe((worth * BigInt(10_000 - A_LOSS)) / 10_000n)
  }
})
it("cancels $39.51 of the $40.94 by today's rule, and pays every fair swap", async () => {
  const rows = new Map((await readRows()).week.map(row => [row[0], row]))
  let [all, kept] = [0, 0]
  for (const [i, { lost, now }] of again.entries()) {
    const s = real[i]!
    const [, got, outside, stellar, , loss] = rows.get(s.tx)!
    expect(BigInt(got)).toBe(BigInt(s.got))
    const least = BigInt(halleysMinimum(`${lowerOf(BigInt(outside), BigInt(stellar))}`))
    expect(parseUnits(now.least, 7), s.tx).toBe(least > BigInt(s.minimum) ? least : BigInt(s.minimum))
    expect(now.ended, s.tx).toBe(BigInt(got) < least ? 'cancelled' : 'paid')
    expect(parseUnits(now.arrived, 7), s.tx).toBe(now.ended === 'paid' ? BigInt(s.got) : 0n)
    if (!lost) expect(now.ended, s.tx).toBe('paid')
    else all += loss
    if (now.ended === 'cancelled') kept += loss
  }
  expect(again.filter(a => a.now.ended === 'cancelled')).toHaveLength(12)
  expect([kept, all].map(n => (n / 1e7).toFixed(2))).toEqual(['39.51', '40.94'])
})
it("saw every loss cancelled by Stellar's own price alone, on the test network", () => {
  expect(again.map(a => a.real)).toEqual(real.map(s => s.tx))
  for (const [i, { lost, asItWas, raised }] of again.entries()) {
    const s = real[i]!
    expect(raised.ended, s.tx).toBe(s.lost ? 'cancelled' : 'paid')
    expect(lost).toBe(s.lost)
    expect(parseUnits(raised.least, 7)).toBe(BigInt(s.least) > BigInt(s.minimum) ? BigInt(s.least) : BigInt(s.minimum))
    if (s.lost) expect(raised.arrived).toBe('0')
    // Left as it was, each one pays what the real one paid.
    expect(parseUnits((asItWas ?? raised).arrived, 7), s.tx).toBe(BigInt(s.got))
  }
})
