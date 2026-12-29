import { readFileSync } from 'node:fs'
import { AQUARIUS } from '@orbit/journeys'
import type { Manifest } from '@orbit/routes'
import type { Chain } from '@orbit/stellar'
import { type Keypair, StrKey, scValToNative, type xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { allowAquarius } from '../src/index.ts'

const shared = JSON.parse(readFileSync(AQUARIUS, 'utf8')) as { contract: string; code: string }
const id = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n))
const rule = {
  token_in: id(1),
  token_out: id(2),
  venues: [{ address: id(3), code: Buffer.alloc(32, 4) }],
  feeds: [id(5), id(6)],
  max_amount_in: 100n,
  window_budget: 1_000n,
  window_ledgers: 720,
  max_loss_bps: 300,
  max_feed_age_secs: 60n,
  max_feed_gap_bps: 150,
}
const manifest = { policy: id(9), connected: {} } as unknown as Manifest

/** A network that keeps the newest rule of each route, as our contract does. */
function network(code: string | null = shared.code) {
  const rules = new Map<string, [number, typeof rule]>()
  const published: string[] = []
  const chain = {
    code: async () => code,
    read: async (_policy: string, _method: string, route: xdr.ScVal) => rules.get(scValToNative(route)) ?? [1, rule],
    send: async (_who: Keypair, operation: xdr.Operation) => {
      const host = (operation.body as any).invokeHostFunctionOp.hostFunction
      const [route, next] = host.invokeContract.args.map(scValToNative)
      published.push(route)
      rules.set(route, [(rules.get(route)?.[0] ?? 1) + 1, next])
    },
  } as unknown as Chain
  return { chain, rules, published }
}
const admin = {} as Keypair

it('adds one place to both rules, changes no other term, and does it only once', async () => {
  const n = network()
  expect(await allowAquarius(n.chain, admin, manifest)).toEqual(['SWAP_OUT', 'SWAP_HOME'])
  for (const [revision, next] of n.rules.values()) {
    expect(revision).toBe(2)
    const { venues, ...terms } = next
    const { venues: before, ...same } = rule
    expect(terms).toEqual(same)
    expect(venues.map(v => [v.address, Buffer.from(v.code).toString('hex')])).toEqual([
      [before[0]!.address, before[0]!.code.toString('hex')],
      [shared.contract, shared.code],
    ])
  }
  expect(await allowAquarius(n.chain, admin, manifest)).toEqual([])
  expect(n.published).toHaveLength(2)
})

it('changes nothing when the adapter is gone, or runs other code', async () => {
  for (const code of [null, '00'.repeat(32)]) {
    const n = network(code)
    expect(await allowAquarius(n.chain, admin, manifest)).toEqual([])
    expect(n.published).toEqual([])
  }
})
