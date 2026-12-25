import { Address, Keypair, Networks, type Operation, SorobanDataBuilder, StrKey, TransactionBuilder, hash, xdr } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { type Shelf, Tab, tab } from '../src/index.ts'

const [buyer, seller] = [Keypair.random(), Keypair.random().publicKey()]
const [channel, coin] = [StrKey.encodeContract(Buffer.alloc(32, 1)), StrKey.encodeContract(Buffer.alloc(32, 2))]
const [SHOP, RPC] = ['http://shop.test/look', 'https://stellar.test/']
/** Longer than Stellar's test server has ever taken to answer us. */
const SILENCE = 75_000

/** What the channel itself would answer: the exact bytes that a buyer has to sign for this total. */
function toSign(transaction: string) {
  const [asked] = TransactionBuilder.fromXDR(transaction, Networks.TESTNET).operations as Operation.InvokeHostFunction[]
  const [total] = asked!.func.invokeContract().args()
  const entry = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })
  return xdr.ScVal.scvBytes(
    xdr.ScVal.scvMap([
      entry('amount', total!),
      entry('channel', new Address(channel).toScVal()),
      entry('domain', xdr.ScVal.scvSymbol('chancmmt')),
      entry('network', xdr.ScVal.scvBytes(hash(Buffer.from(Networks.TESTNET)))),
    ]).toXDR(),
  )
}

function shelf(): Shelf {
  const kept = new Map<string, unknown>()
  return {
    get: async (key: string) => kept.get(key) ?? null,
    put: async (key: string, value: unknown) => void kept.set(key, value),
    delete: async (key: string) => void kept.delete(key),
    update: async (key: string, change: (was: unknown) => { op: string; value?: unknown; result: unknown }) => {
      const next = change(kept.get(key) ?? null)
      if (next.op === 'set') kept.set(key, next.value)
      if (next.op === 'delete') kept.delete(key)
      return next.result
    },
  } as unknown as Shelf
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('waits for a silent server, on both sides of the counter', async () => {
  vi.useFakeTimers()
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const limit = new AbortController()
    setTimeout(() => limit.abort(), ms)
    return limit.signal
  })
  const kept: bigint[] = []
  const open = tab({ channel, buyerKey: buyer.publicKey(), seller, coin, price: '0.01', shelf: shelf(), rpc: RPC })
  let asked = 0
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init)
    if (request.url === SHOP) {
      const gaveUp = new Promise<never>((_, fail) => request.signal.addEventListener('abort', () => fail(new Error('the buyer gave up'))))
      const keep = async (p: { total: bigint }) => void kept.push(p.total)
      return Promise.race([open(request, { look: 1 }, keep, async () => 1_000_000n), gaveUp])
    }
    const { id, method, params } = (await request.json()) as { id: number; method: string; params: { transaction: string } }
    expect(method).toBe('simulateTransaction')
    asked++
    await new Promise(done => setTimeout(done, SILENCE))
    return Response.json({
      jsonrpc: '2.0',
      id,
      result: {
        latestLedger: 1,
        minResourceFee: '1',
        transactionData: new SorobanDataBuilder().build().toXDR('base64'),
        events: [],
        results: [{ auth: [], xdr: toSign(params.transaction).toXDR('base64') }],
      },
    })
  })
  const bought = new Tab({ url: SHOP, channel, secret: buyer.secret(), rpc: RPC }).next(100_000n)
  bought.catch(() => {})
  await vi.advanceTimersByTimeAsync(2 * SILENCE + 5_000)
  expect(await bought).toMatchObject({ status: 200, body: { look: 1 } })
  expect([asked, kept]).toEqual([2, [100_000n]])
})
