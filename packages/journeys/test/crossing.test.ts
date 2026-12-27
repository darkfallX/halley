import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '@orbit/db'
import type { Chain, Outcome } from '@orbit/stellar'
import { finishCrossings } from '../src/index.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(() => store.db.exec('truncate experiments, stamps, runs, steps, attempts, events, outbox, leases, crossings'))
afterEach(() => vi.unstubAllGlobals())
const me = Keypair.random().publicKey()

/** One dollar that we sent to Arc, on a Stellar that says this about it. Circle delivers it on the other side. */
async function toArc(settle: () => Promise<Partial<Outcome>>, circle: object = { forwardTxHash: '0xthere' }) {
  await store.createRun('r', { network: 'testnet', actor: 'x', idempotencyKey: 'k', route: 'R05', params: {}, steps: ['one'] })
  await store.saveCrossing({ runId: 'r', seq: 0, direction: 'to-arc', sourceTx: 'left', amount: '10', recipient: me })
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    return new Response(
      JSON.stringify({ messages: [{ message: '0xab', attestation: '0xcd', status: 'complete', eventNonce: '1', ...circle }] }),
    )
  })
  const settled: [string, number][] = []
  const chain = {
    settle: (hash: string, until: number) => (settled.push([hash, until]), settle()),
    send: () => {
      throw new Error('nothing may be sent on Stellar for this one')
    },
  } as unknown as Chain
  const done = await finishCrossings(store, chain, Keypair.random(), 0.1).catch((error: Error) => error.message)
  const [row] = await store.crossings('all')
  return { done, asked, settled, row }
}

it('forgets a dollar for Arc only when Stellar says that it never left', async () => {
  for (const status of ['failed', 'expired'] as const) {
    const { done, asked, row } = await toArc(async () => ({ status }))
    expect(done).toEqual([{ left: 'left', direction: 'to-arc', arrived: 'it never left, so nothing is missing' }])
    expect([asked, row]).toEqual([[], undefined])
    await store.db.exec('truncate experiments, stamps, runs, steps, attempts, events, outbox, leases, crossings')
  }
})

it('keeps a dollar for Arc on the books when Stellar is silent', async () => {
  const { done, row } = await toArc(async () => {
    throw new Error('connection lost')
  })
  expect([done, row?.state]).toEqual(['connection lost', 'left'])
})

it('finishes a dollar that left for Arc without sending anything itself', async () => {
  const { done, asked, settled, row } = await toArc(async () => ({ status: 'success' }))
  expect(done).toEqual([{ left: 'left', direction: 'to-arc', arrived: '0xthere' }])
  expect(asked).toEqual([expect.stringMatching(/\/v2\/messages\/27\?transactionHash=left$/)])
  expect(row).toMatchObject({ state: 'arrived', delivered_tx: '0xthere' })
  // Stellar may take it for 60 seconds after signing. Asked with less time, a late one would look as if it never left.
  expect(settled).toEqual([['left', Math.floor(row!.created_at.getTime() / 1000) + 90]])
})

it('says so when Circle approved it and could not deliver it, and keeps it on the books', async () => {
  const { done, row } = await toArc(async () => ({ status: 'success' }), { forwardState: 'FAILED' })
  expect(done).toBe('Circle approved it, but could not deliver it')
  expect(row).toMatchObject({ state: 'approved', delivered_tx: null })
})
