import { readFile } from 'node:fs/promises'
import { parseUnits } from '@orbit/domain'
import { halleysMinimum, lostMoney, lowerOf, worthBy } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { byAccount, byPlace } from '../src/two-prices.ts'

type Case = Record<'tx' | 'at' | 'loss' | 'paid' | 'got' | 'minimum', string> & {
  from: 'USDC'
  to: 'EURC'
  lost: boolean
  lossBps: number
  pool: { in: string; out: string }
  worth: { outside: string; stellar: string }
  written?: { tx: string; at: string; price: string; stellar: string }
}
type Sent = { tx: string; ended: string; arrived: string }
type Again = { real: string; lost: boolean; asItWas: Sent | null; now: Sent & { least: string } }
const read = async <T>(file: string) => (JSON.parse(await readFile(file, 'utf8')) as { swaps: T[] }).swaps
const real = await read<Case>('datasets/dollars-to-euros.json')
const again = await read<Again>('evidence/swaps/dollars-to-euros.json')
const leastFor = (s: Case) => BigInt(halleysMinimum(`${lowerOf(BigInt(s.worth.outside), BigInt(s.worth.stellar))}`))

it("holds eleven swaps from dollars to euros that Soroswap's own formula pays to the last digit", () => {
  expect(real).toHaveLength(11)
  expect(new Set(real.map(s => s.tx)).size).toBe(11)
  for (const s of real) {
    const into = BigInt(s.paid) - (BigInt(s.paid) * 3n + 999n) / 1_000n
    expect((into * BigInt(s.pool.out)) / (BigInt(s.pool.in) + into), s.tx).toBe(BigInt(s.got))
    expect([s.from, s.to]).toEqual(['USDC', 'EURC'])
    expect(s.lost, s.tx).toBe(lostMoney({ lossBps: s.lossBps, lost: s.loss }))
  }
})
it('cancels the one that lost, and pays the ten fair ones what the real ones paid', () => {
  expect(again.map(a => a.real)).toEqual(real.map(s => s.tx))
  for (const [i, { lost, asItWas, now }] of again.entries()) {
    const s = real[i]!
    const least = leastFor(s)
    expect(lost).toBe(s.lost)
    expect(parseUnits(now.least, 7), s.tx).toBe(least > BigInt(s.minimum) ? least : BigInt(s.minimum))
    expect(now.ended, s.tx).toBe(s.lost ? 'cancelled' : 'paid')
    expect(parseUnits((asItWas ?? now).arrived, 7), s.tx).toBe(BigInt(s.got))
  }
  expect(again.filter(a => a.lost)).toHaveLength(1)
})
it('had its price on Stellar before the one that lost, and needs nothing else to refuse it', () => {
  const s = real.find(one => one.lost)!
  expect(Date.parse(s.at) - Date.parse(s.written!.at)).toBe(12_000)
  const fair = worthBy(s.written!.price, s, s.written!.stellar)!
  expect(fair).toBe(lowerOf(BigInt(s.worth.outside), BigInt(s.worth.stellar)))
  expect(BigInt(s.got) < BigInt(halleysMinimum(`${fair}`))).toBe(true)
})
it('counts 120 losses of ten accounts by where they were sent', async () => {
  const places = await byPlace()
  const sum = (of: 'lost' | 'caught' | 'dollars' | 'saved') => places.reduce((all, p) => all + p[of], 0)
  expect([sum('lost'), sum('caught')]).toEqual([120, 70])
  expect([sum('dollars'), sum('saved')].map(n => n.toFixed(2))).toEqual(['512.05', '308.46'])
  expect(places.find(p => p.place === 'Soroswap')).toMatchObject({ accounts: 2, lost: 61, caught: 47 })
  const { lost } = JSON.parse(await readFile('evidence/swaps/who-lost.json', 'utf8')) as { lost: [string, number, string][] }
  expect(new Set(lost.map(l => l[1])).size).toBe(10)
  // For seven of the ten, today's rule stops at least one.
  expect(await byAccount()).toEqual({ accounts: 10, helped: 7 })
  // Never an account: a number stands in its place.
  expect(JSON.stringify(lost)).not.toMatch(/\bG[A-Z2-7]{55}\b/)
})
