import { readFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import type { Chain } from '@orbit/stellar'
import { R01_STEPS, runLap } from '../src/lap.ts'
import type { Manifest } from '../src/manifest.ts'
import type { FeedKeeper } from '../src/upkeep.ts'

let store: Store
let manifest: Manifest
beforeAll(async () => {
  store = await openStore()
  manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
}, 60_000)
afterAll(() => store.close())

/** A network that does what the contracts do: 0.7% lost on the way out, 0.3% on the way home, and no to anything huge. */
function pretend(owner: string) {
  const held = { ODUSD: 1_000_0000000n, ODEUR: 0n }
  const name = (token: string) => (token === manifest.assets.ODUSD ? 'ODUSD' : 'ODEUR') as keyof typeof held
  let sent = 0
  const chain = {
    ledger: async () => 100,
    balance: async (token: string) => held[name(token)],
    read: async (contract: string, method: string) => {
      if (method === 'active_policy') return [1, null]
      if (method === 'next_nonce') return 1n
      if (method === 'preview') return { floor_out: 1n }
      return contract === manifest.pools.A ? 9_930_000n : 9_900_000n
    },
    simulate: async () => ({}),
    sign: () => ({ hash: `${owner}-${sent}`, validUntil: 1, bytes: '' }),
    submit: async ({ hash }: { hash: string }) => {
      const settled = { status: 'success', hash, ledger: 101, feePaid: 100n }
      const [debit, credit] = [[10_000_000n, 9_930_000n], [9_930_000n, 9_900_000n]][sent] ?? []
      if (sent === 0) [held.ODUSD, held.ODEUR] = [held.ODUSD - debit!, credit!]
      if (sent === 1) [held.ODUSD, held.ODEUR] = [held.ODUSD + credit!, 0n]
      return { ...settled, value: sent++ === 2 ? ['Refused', 14] : { debit, credit } }
    },
  }
  return chain as unknown as Chain
}
const account = Keypair.random()
const feeds = { fresh: async () => {} } as unknown as FeedKeeper
async function lap(id: string) {
  await store.createRun(id, { network: 'testnet', actor: 'someone', idempotencyKey: id, route: 'R01', params: {}, steps: R01_STEPS })
  await store.claimRun(['R01'])
  return runLap({ chain: pretend(id), store, manifest, feeds, account, id, atoms: 10_000_000n })
}

it('goes out, comes home, and is refused the trade that is too large', async () => {
  expect(await lap('one')).toMatchObject({ state: 'COMPLETED', refusal: { code: 14 }, accounting: { returned: '9900000', principalDelta: '-100000', networkFees: '300' } })
})

it('lets the next lap use the same account at once', async () => {
  expect((await lap('two')).stoppedAt).toBeNull()
  expect((await lap('three')).stoppedAt).toBeNull()
})
