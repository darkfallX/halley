import { Keypair, StrKey, scValToNative } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '@orbit/db'
import type { Chain } from '@orbit/stellar'
import { USDC } from '../src/money.ts'
import { CHANNEL_CODE, Looks, WAIT, type closeTab } from '../src/tabs.ts'

// The payment library is over two thousand files. What we decide ourselves can be tested without it.
const { library, said } = vi.hoisted(() => {
  const said: string[] = []
  const library = {
    stopTab: vi.fn(async (_: unknown, channel: string) => void said.push(`stop ${channel}`)),
    tab: vi.fn(() => async (_request: unknown, _look: unknown, _save: unknown, held: () => Promise<bigint>) => ({ held: await held() })),
  }
  return { library, said }
})
vi.mock('@orbit/metered', () => library)

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(async () => {
  await store.db.exec('truncate vouchers, closed_tabs')
  said.length = 0
  vi.clearAllMocks()
})
const seller = Keypair.random()
const buyer = Keypair.random()
const [A, B] = [1, 2].map(n => StrKey.encodeContract(Buffer.alloc(32, n))) as [string, string]
const [first, second] = ['11'.repeat(64), '22'.repeat(64)]

/** A chain where each tab holds this much, and which writes down what is sent. */
function shop(holds: Record<string, bigint>, contract: unknown = null) {
  const chain = {
    server: { serverURL: 'http://127.0.0.1' },
    balance: async (coin: string, owner: string) => (coin === USDC.contract ? holds[owner]! : 0n),
    contract: async () => contract,
    send: async (by: Keypair, call: ReturnType<typeof closeTab>) => {
      const body = call.body as unknown as {
        invokeHostFunctionOp: { hostFunction: { invokeContract: { functionName: string; args: never[] } } }
      }
      const { functionName, args } = body.invokeHostFunctionOp.hostFunction.invokeContract
      said.push(
        `${by === seller ? 'seller' : 'stranger'} ${functionName} ${args.map(a => [scValToNative(a)].map(v => (typeof v === 'bigint' ? v : Buffer.from(v).toString('hex')))).join(' ')}`,
      )
    },
  }
  return new Looks({ store, chain: chain as unknown as Chain, seller, newest: async () => ({ digest: 'd', body: {} }) })
}
const age = (minutes: number) => store.db.exec(`update vouchers set created_at = now() - interval '${minutes} minutes'`)

it('collects the newest promise of a tab that nobody uses, once', async () => {
  await store.saveVoucher(A, 100_000n, 'look', first)
  await store.saveVoucher(A, 200_000n, 'look', second)
  const looks = shop({ [A]: 5n })
  await age(9)
  expect(await looks.closeIdle()).toBe(0)
  await age(11)
  expect(await looks.closeIdle()).toBe(1)
  // No new promise is taken before the last one is read, or it would be lost.
  expect(said).toEqual([`stop ${A}`, `seller close 200000 ${second}`])
  expect(await looks.state(A)).toEqual({ channel: A, readings: 2, promised: '0.0200000', closed: true })
  expect(await looks.closeIdle()).toBe(0)
  expect(said).toHaveLength(2)
})

it('sends nothing for a tab that is already empty, and still writes it off', async () => {
  await store.saveVoucher(A, 100_000n, 'look', first)
  await store.saveVoucher(B, 100_000n, 'look', second)
  await age(11)
  const looks = shop({ [A]: 0n, [B]: 1n })
  expect(await looks.closeIdle()).toBe(2)
  expect(said.filter(s => s.startsWith('seller'))).toEqual([`seller close 100000 ${second}`])
  expect([(await looks.state(A)).closed, (await looks.state(B)).closed]).toEqual([true, true])
})

it('does not call a tab closed when closing it failed', async () => {
  await store.saveVoucher(A, 100_000n, 'look', first)
  await age(11)
  const looks = shop({ [A]: 1n })
  vi.spyOn(said, 'push')
    .mockReturnValueOnce(0)
    .mockImplementationOnce(() => {
      throw new Error('connection lost')
    })
  await expect(looks.closeIdle()).rejects.toThrow('connection lost')
  vi.restoreAllMocks()
  expect((await looks.state(A)).closed).toBe(false)
})

it('has nothing to collect on a tab without a promise', async () => {
  const looks = shop({})
  expect(await looks.stop(A)).toBeNull()
  expect(await looks.state(A)).toEqual({ channel: A, readings: 0, promised: '0.0000000', closed: false })
})

const real = {
  code: CHANNEL_CODE,
  stored: {
    To: seller.publicKey(),
    Token: USDC.contract,
    CommitmentKey: StrKey.decodeEd25519PublicKey(buyer.publicKey()),
    RefundWaitingPeriod: WAIT,
  },
}
const visit = (contract: unknown) => shop({ [A]: 7n }, contract).onTab(new Request('http://127.0.0.1'), A) as Promise<unknown>
it('trusts a promise only on the channel we know, that pays us, and keeps the money long enough', async () => {
  expect(await visit(real)).toEqual({ held: 7n })
  expect(library.tab).toHaveBeenCalledWith(
    expect.objectContaining({
      channel: A,
      buyerKey: buyer.publicKey(),
      seller: seller.publicKey(),
      coin: USDC.contract,
      price: '0.0100000',
    }),
  )
  const other = (stored: object) => ({ ...real, stored: { ...real.stored, ...stored } })
  const wrong: [unknown, string][] = [
    [null, 'not the payment channel we know'],
    [{ ...real, code: '00'.repeat(32) }, 'not the payment channel we know'],
    [other({ To: buyer.publicKey() }), 'does not pay us in test USDC'],
    [other({ Token: A }), 'does not pay us in test USDC'],
    [other({ RefundWaitingPeriod: WAIT - 1 }), 'lets the money leave too soon'],
  ]
  for (const [contract, why] of wrong) await expect(visit(contract)).rejects.toThrow(why)
})

it('counts nothing as held once the buyer has begun to take it back', async () => {
  expect(await visit({ ...real, stored: { ...real.stored, CloseEffectiveAtLedger: 9 } })).toEqual({ held: 0n })
})
