import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { Keypair, StrKey, scValToNative } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { constantProductOut } from '@orbit/domain'
import { load, scenarios } from '@orbit/history'
import { type Manifest, labCapacity } from '@orbit/routes'
import { type Chain, Refused } from '@orbit/stellar'
import { fromCapacity, fromMoment, pays, runPlan, standIn, testCase, verdict } from '../src/index.ts'

const ONE = 10_000_000n
const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))

it('builds a pool that pays exactly what a real place offered', () => {
  for (const [amount, offer] of [
    [25_000_000_000n, 21_345_678_901n],
    [10_000_000n, 1n],
    [10_000n, 99_999n],
    [123_456_789n, 987_654_321_012n],
  ] as const) {
    const [x, y] = standIn(amount, offer)
    expect(constantProductOut(amount, x, y)).toBe(offer)
  }
})

it('rebuilds an answer about how much can go, one pool per place', async () => {
  const report = await labCapacity('ODUSD', 'ODEUR', { amount: 10_000n * ONE })
  const saved = { id: 'x', digest: 'd', report }
  const plan = fromCapacity(saved, 'A')
  expect([plan.first, pays(plan, 'A'), pays(plan, 'B')]).toEqual(['A', 90_661_089_388n, 98_715_803_439n])
  expect([
    verdict(plan.prices.map(BigInt), 10_000n * ONE, pays(plan, 'A')),
    verdict(plan.prices.map(BigInt), 10_000n * ONE, pays(plan, 'B')),
  ]).toEqual([14, 0])
  expect(fromCapacity(saved).first).toBe('B')
  expect(() => fromCapacity(saved, 'C')).toThrow('there is no "C"')
  expect(() => fromCapacity({ ...saved, report: { ...report, question: { ...report.question, amount: null } } })).toThrow(
    'Ask again with an amount',
  )
  expect(() => fromCapacity({ ...saved, report: { ...report, to: 'ODUSD' } })).toThrow('round trip')
  const missing = (v: 'fail' | 'unknown') => ({
    ...report,
    candidates: report.candidates.map(c => (c.id === 'A' ? { ...c, asked: { ...c.asked!, verdict: v, stops: [] } } : c)),
  })
  for (const [v, why] of [
    ['fail', 'offered nothing'],
    ['unknown', 'gave us no answer'],
  ] as const)
    expect(fromCapacity({ ...saved, report: missing(v) }).notes.at(-1)).toContain(why)
  const nothing = { ...report, candidates: report.candidates.map(c => ({ ...c, asked: null })) }
  expect(() => fromCapacity({ ...saved, report: nothing })).toThrow('nothing to rebuild')
})

it('rebuilds moments from both incidents, and agrees with the record about every one', async () => {
  for (const name of ['february', 'august'] as const) {
    const sealed = await load(name)
    for (const s of scenarios(sealed)) {
      const plan = fromMoment(sealed, s.id)
      expect([s.id, `${pays(plan, 'then')}`, verdict(plan.prices.map(BigInt), BigInt(plan.amount), pays(plan, 'then'))]).toEqual([
        s.id,
        s.expected.unprotected,
        s.expected.code,
      ])
      // When the two prices disagree nothing is safe, not even a fair market.
      expect([s.id, verdict(plan.prices.map(BigInt), BigInt(plan.amount), pays(plan, 'fair'))]).toEqual([
        s.id,
        s.expected.code === 13 ? 13 : 0,
      ])
    }
    expect(() => fromMoment(sealed, 'tomorrow')).toThrow('there is no such moment')
  }
})

it('keeps the amount within what our test pools can carry', () => {
  expect(() => testCase(0n)).toThrow()
  expect(() => testCase(100_001n * ONE)).toThrow()
  expect(testCase(ONE).places.map(p => p.id)).toEqual(['small', 'deep'])
})

/** A network that remembers balances and answers like the guard. Only the parts a plan uses. */
function pretend(plan: ReturnType<typeof testCase>, o: { changesItsMind?: boolean } = {}) {
  const held = { usd: BigInt(plan.amount), eur: 0n }
  const made: string[] = []
  let [asked, traded] = [0, 0]
  const poolAt = (venue: string) => plan.places[made.slice(2).indexOf(venue)]!.id
  const venueOf = (order: unknown) => String((scValToNative(order as never) as { venue: string }).venue)
  const chain = {
    fund: async () => {},
    ledger: async () => 100,
    notBefore: () => {},
    balance: async (coin: string) => (coin === manifest.assets.ODUSD ? held.usd : held.eur),
    sendClassic: async () => ({ hash: 'a'.repeat(64), value: null }),
    read: async (_: string, method: string, order: unknown) => {
      if (method === 'next_nonce') return 0n
      if (method === 'active_policy') return [1, {}]
      if (method === 'reserves') return [1n, 1n]
      asked++
      const id = poolAt(venueOf(order))
      const code = verdict(plan.prices.map(BigInt), BigInt(plan.amount), pays(plan, id))
      if (code || (o.changesItsMind && asked > plan.places.length)) throw new Refused('no', code || 14)
      return { floor_out: 1n }
    },
    send: async (_: Keypair, op: unknown) => {
      const name = JSON.stringify(op, (_k, v) => (typeof v === 'bigint' ? `${v}` : v))
      if (name.includes('create_contract_v2')) {
        const id = StrKey.encodeContract(randomBytes(32))
        made.push(id)
        return { hash: 'b'.repeat(64), value: id, ledger: 1 }
      }
      if (name.includes('execute_exact_in')) {
        traded++
        ;[held.usd, held.eur] = [0n, pays(plan, 'deep')]
      }
      return { hash: 'c'.repeat(64), value: name.includes('check_and_record') ? ['Refused', 14] : null, ledger: 1 }
    },
  }
  return { chain: chain as unknown as Chain, traded: () => traded }
}
const keys = { admin: Keypair.random(), issuer: Keypair.random() }

it('trades only what was approved, and nothing when nobody answers', async () => {
  const plan = testCase()
  const yes = pretend(plan)
  const done = await runPlan(plan, {
    chain: yes.chain,
    manifest,
    keys,
    choose: async offers => ({ place: 'deep', atLeast: BigInt(offers.find(x => x.place === 'deep')!.atLeast!) }),
  })
  expect([done.problem, done.state, yes.traded()]).toEqual([null, 'as expected', 1])
  expect(done.plan).toMatchObject({
    choice: { place: 'deep' },
    offers: [
      { place: 'small', code: 14, atLeast: null },
      { place: 'deep', code: 0 },
    ],
  })

  const no = pretend(plan)
  const left = await runPlan(plan, { chain: no.chain, manifest, keys, choose: async () => null })
  expect([left.problem, left.state, no.traded(), left.plan!.choice]).toEqual([null, 'as expected', 0, null])

  // The guard said yes, and then no, before the trade was sent.
  const late = pretend(plan, { changesItsMind: true })
  const stopped = await runPlan(plan, { chain: late.chain, manifest, keys, choose: async () => ({ place: 'deep', atLeast: 1n }) })
  expect([stopped.state, late.traded()]).toEqual(['not as expected', 0])
})

it('gives the lab account enough for even the most lopsided market', async () => {
  const plan = fromMoment(await load('february'), 'empty-market')
  const net = pretend(plan)
  const paid: string[] = []
  const chain = {
    ...net.chain,
    sendClassic: async (_: unknown, ops: unknown[]) => (paid.push(JSON.stringify(ops)), { hash: 'a'.repeat(64), value: null }),
  } as unknown as Chain
  await runPlan(plan, { chain, manifest, keys, choose: async () => null })
  const needs = plan.places.reduce((sum, p) => sum + BigInt(p.holds[0]) + BigInt(p.holds[1]), 0n)
  expect(paid[0]).toContain(needs.toString())
})
