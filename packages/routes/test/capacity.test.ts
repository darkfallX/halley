import { readFile } from 'node:fs/promises'
import { constantProductOut } from '@orbit/domain'
import { DEPTH_V1, UNIT } from '@orbit/market'
import { type Chain, Refused } from '@orbit/stellar'
import { scValToNative, type xdr } from '@stellar/stellar-sdk'
import { beforeEach, expect, it } from 'vitest'
import { type Manifest, labCapacity } from '../src/index.ts'

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const BIG = 200_000n * UNIT
/** Pretend contracts that behave like ours, with a few ways to misbehave. */
const world = { pools: structuredClone(DEPTH_V1.pools), tradeAfter: Infinity, lie: 0n, asleep: false, homeBudget: BIG, reads: 0 }
beforeEach(
  () =>
    void Object.assign(world, {
      pools: structuredClone(DEPTH_V1.pools),
      tradeAfter: Infinity,
      lie: 0n,
      asleep: false,
      homeBudget: BIG,
      reads: 0,
    }),
)

function quote(pool: string, token: string, amount: bigint) {
  const name = (['A', 'B', 'C'] as const).find(p => manifest.pools[p] === pool)!
  const [usd, eur] = world.pools[name]
  return token === manifest.assets.ODUSD
    ? constantProductOut(amount, usd, eur) - world.lie
    : constantProductOut(amount, eur, usd) - world.lie
}
const chain = {
  ledger: async () => 100,
  async read(contract: string, method: string, ...raw: xdr.ScVal[]) {
    const args = raw.map(a => scValToNative(a))
    if (method === 'reserves') return [...world.pools[(['A', 'B', 'C'] as const).find(p => manifest.pools[p] === contract)!]]
    if (method === 'active_policy') return [3, { max_amount_in: BIG, max_loss_bps: 300 }]
    if (method === 'budget_left') return args[0] === 'HOME' ? world.homeBudget : BIG
    if (method === 'latest') return { price: UNIT }
    if (method === 'next_nonce') return 7n
    if (++world.reads === world.tradeAfter) world.pools.A[0] += 50n * UNIT // somebody else trades
    if (method === 'quote') return quote(contract, args[0], args[1])
    if (method === 'preview') {
      if (world.asleep) throw new Refused('no prices', 12)
      const out = quote(args[0].venue, args[0].token_in, args[0].amount_in)
      if (out * 10_000n < args[0].amount_in * 9_700n) throw new Refused('below the floor', 14)
      return { quoted_out: out }
    }
    throw new Error(`unexpected ${method}`)
  },
} as unknown as Chain
const live = { chain, manifest }

it('is exact when the contracts agree', async () => {
  const report = await labCapacity('ODUSD', 'ODEUR', { amount: 5_000n * UNIT }, { live })
  expect(report.problems).toEqual([])
  expect(report.candidates.map(c => [c.id, c.certainty, c.largestPassing, c.checks.length, c.checks.every(k => k.match)])).toEqual([
    ['B', 'exact', '279188079701', 6, true],
    ['A', 'exact', '27918807968', 6, true],
  ])
})

it('looks again when somebody trades in the middle, and is then exact', async () => {
  world.tradeAfter = 1
  const report = await labCapacity('ODUSD', 'ODEUR', {}, { live })
  expect(report.problems).toEqual([])
  expect(report.candidates.find(c => c.id === 'A')).toMatchObject({ certainty: 'exact' })
  expect(report.candidates.find(c => c.id === 'A')!.largestPassing).not.toBe('27918807968')
})

it('says so plainly when our own maths is wrong, instead of blaming a trade', async () => {
  world.lie = 1n
  const report = await labCapacity('ODUSD', 'ODEUR', {}, { live })
  expect(report.problems.join()).toContain('disagree with our maths')
  expect(report.candidates.every(c => c.certainty === 'sampled')).toBe(true)
})

it("is not held back by the other direction's limit", async () => {
  world.homeBudget = 5n * UNIT
  expect((await labCapacity('ODUSD', 'ODEUR', {}, { live })).candidates[0]!.largestPassing).toBe('279188079701')
  const lap = (await labCapacity('ODUSD', 'ODUSD', {}, { live })).candidates[0]!
  expect(lap.limitedBy).toMatchObject({ venue: 'Pool C', reason: 'too_large' })
})

it('says when the guard could not be asked', async () => {
  world.asleep = true
  const report = await labCapacity('ODUSD', 'ODEUR', {}, { live })
  expect(report.problems.join()).toContain('asleep')
  expect(report.candidates[0]!.checks.every(k => k.what.includes('own quote') && k.match)).toBe(true)
})
