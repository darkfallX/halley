import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { Account, Keypair, Operation, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { encodePaymentSignatureHeader } from '@x402/core/http'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openStore, type Store } from '@orbit/db'
import { TESTNET, address, call, i128 } from '@orbit/stellar'
import { payFor, sign } from '../src/buyer.ts'
import { AppFault } from '../src/fault.ts'
import { USDC, XLM } from '../src/money.ts'
import { PaidReports, REPORT_PRICE, paymentIn } from '../src/shop.ts'

const [us, buyer] = [Keypair.random().publicKey(), Keypair.random().publicKey()]
const { privateKey } = generateKeyPairSync('ed25519')
let store: Store
let report: string
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(async () => {
  await store.db.exec('truncate orders, capacity_reports')
  report = randomUUID()
  await store.saveCapacity(report, 'q', { network: 'mainnet', best: 'x' })
  ledger = 100
  settled = []
  landed = new Map()
  eachPass = 0
})

let nonce = 1n
/** A payment as a buyer's wallet would build it, valid until ledger 110 unless told otherwise. */
function pay(o: { atoms?: bigint; to?: string; coin?: string; method?: string; claims?: object; until?: number } = {}) {
  const plain = call(o.coin ?? USDC.contract, o.method ?? 'transfer', address(buyer), address(o.to ?? us), i128(o.atoms ?? REPORT_PRICE))
  const func = plain.body.type === 'invokeHostFunction' ? plain.body.invokeHostFunctionOp.hostFunction : null
  if (func?.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a call')
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: address(buyer).type === 'scvAddress' ? (address(buyer) as { address: xdr.ScAddress }).address : null!,
        nonce: nonce++,
        signatureExpirationLedger: o.until ?? 110,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract),
      subInvocations: [],
    }),
  })
  const transaction = new TransactionBuilder(new Account(buyer, '1'), { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [auth] }))
    .setTimeout(60)
    .build()
    .toXDR()
  return encodePaymentSignatureHeader({ x402Version: 2, accepted: { ...shop().terms, ...o.claims }, payload: { transaction } })
}

let ledger: number
let settled: string[]
/** How many ledgers go by while the payment service has a payment. */
let eachPass: number
/** What really happened on the network, by payment mark. */
let landed: Map<string, string>
type Mode = 'works' | 'lands, but the answer is lost' | 'never lands' | 'sends it when asked again'
const NOT_SENT = 'settle_exact_stellar_transaction_submission_failed'
/** What x402's service really answered on 25 December 2026, with a web page behind it. */
const TIMED_OUT = 'Facilitator settle failed (504)'
/** The same payment may be passed on more than once. This is how many different ones were. */
const different = () => new Set(settled).size
const shop = (mode: Mode = 'works', valid = true) =>
  new PaidReports({
    store,
    payTo: us,
    key: privateKey,
    chain: { ledger: async () => ledger, settle: async hash => ({ status: 'success', hash, ledger, value: null, feePaid: 0n }) },
    find: async mark => landed.get(mark) ?? null,
    facilitator: {
      verify: async () => (valid ? { isValid: true, payer: buyer } : { isValid: false, invalidReason: 'bad signature' }),
      settle: async offered => {
        const p = paymentIn(String(offered.payload.transaction))!
        const hash = `hash${settled.push(String(p.nonce))}`
        ledger += eachPass
        if (mode === 'sends it when asked again' && settled.length === 1)
          return { success: false, transaction: '', network: 'stellar:testnet', errorReason: NOT_SENT }
        if (mode !== 'never lands') landed.set(`${p.from}:${p.nonce}`, hash)
        if (mode === 'never lands' || mode === 'lands, but the answer is lost')
          throw new Error(`${TIMED_OUT}: <!DOCTYPE html> <html class="no-js" lang="en-US">`)
        return { success: true, transaction: hash, network: 'stellar:testnet', payer: buyer }
      },
    },
  })
const ask = (s: PaidReports, order: string, payment?: string) => s.sell({ order, report, url: 'http://x/', payment })

it('charges once, however often and however fast it is asked', async () => {
  const [order, payment] = [randomUUID(), pay()]
  const all = await Promise.all([1, 2, 3].map(() => ask(shop(), order, payment)))
  expect(settled).toHaveLength(1)
  expect(all.map(r => r.status).filter(s => s !== 200 && s !== 409)).toEqual([])
  const again = await ask(shop(), order, pay())
  expect([again.status, again.body.transaction]).toEqual([200, 'hash1'])
  expect(settled).toHaveLength(1)
})

it('finds a payment whose answer was lost, instead of charging again', async () => {
  const [order, payment] = [randomUUID(), pay()]
  const first = await ask(shop('lands, but the answer is lost'), order, payment)
  expect([first.status, first.body.transaction]).toEqual([200, 'hash1'])
  // The same when nobody could tell at the time.
  const other = randomUUID()
  expect((await ask(shop('never lands'), other, pay())).body.code).toBe('STILL_SETTLING')
  landed.set((await store.order(other))!.payment_digest!, 'late')
  expect((await ask(shop(), other)).body.transaction).toBe('late')
  expect(different()).toBe(2)
})

it('lets the buyer pay again only once the first payment can no longer happen', async () => {
  const order = randomUUID()
  expect((await ask(shop('never lands'), order, pay())).status).toBe(409)
  ledger = 114
  expect((await ask(shop(), order, pay())).body.code).toBe('STILL_SETTLING')
  expect(different()).toBe(1)
  ledger = 116
  expect((await ask(shop(), order)).body.code).toBe('PAYMENT_REQUIRED')
  expect((await ask(shop(), order, pay())).body.code).toBe('EXPIRED')
  expect((await ask(shop(), order, pay({ until: 126 }))).status).toBe(200)
})

it('passes the same payment on again when the service did not send it, and says why it had not', async () => {
  const reply = await ask(shop('sends it when asked again'), randomUUID(), pay())
  expect([reply.status, reply.body.service]).toEqual([200, NOT_SENT])
  expect([settled.length, different(), landed.size]).toEqual([2, 1, 1])
})

it('stops passing a payment on after five times, and as soon as its approval has run out', async () => {
  const reply = await ask(shop('never lands'), randomUUID(), pay())
  expect(reply).toMatchObject({ status: 409, body: { code: 'STILL_SETTLING', service: TIMED_OUT } })
  expect(settled).toHaveLength(5)
  // Now six ledgers go by each time. The approval is good for ten.
  settled = []
  eachPass = 6
  await ask(shop('never lands'), randomUUID(), pay({ until: ledger + 10 }))
  expect(settled).toHaveLength(2)
})

it('settles what a crash left open, without the buyer', async () => {
  const [lost, never] = [randomUUID(), randomUUID()]
  for (const order of [lost, never]) await ask(shop('never lands'), order, pay())
  landed.set((await store.order(lost))!.payment_digest!, 'late')
  expect(await shop().catchUp()).toEqual([{ order: lost, state: 'paid' }])
  ledger = 116
  expect(await shop().catchUp()).toEqual([{ order: never, state: 'open' }])
  expect(different()).toBe(2)
})

it('reads the payment itself, and never passes a bad one on', async () => {
  const code = async (payment: string) => (await ask(shop(), randomUUID(), payment)).body.code
  expect(await code(pay({ atoms: REPORT_PRICE - 1n }))).toBe('UNDERPAID')
  expect(await code(pay({ atoms: REPORT_PRICE + 1n }))).toBe('UNDERPAID')
  expect(await code(pay({ claims: { amount: '1' } }))).toBe('OTHER_TERMS')
  expect(await code(pay({ to: buyer }))).toBe('WRONG_PAYMENT')
  expect(await code(pay({ coin: XLM.contract }))).toBe('WRONG_PAYMENT')
  expect(await code(pay({ method: 'approve' }))).toBe('UNREADABLE')
  expect(await code('not a payment')).toBe('UNREADABLE')
  expect((await ask(shop('works', false), randomUUID(), pay())).body.code).toBe('NOT_VALID')
  expect(settled).toEqual([])
})

it('never lets one payment buy two reports', async () => {
  const payment = pay()
  expect((await ask(shop(), randomUUID(), payment)).status).toBe(200)
  expect((await ask(shop(), randomUUID(), payment)).body.code).toBe('PAYMENT_USED')
  const fresh = pay()
  const both = await Promise.allSettled([ask(shop(), randomUUID(), fresh), ask(shop(), randomUUID(), fresh)])
  expect(both.filter(r => r.status === 'fulfilled' && r.value.status === 200)).toHaveLength(1)
  expect(settled).toHaveLength(2)
})

it('keeps an order number for the thing it was first used for', async () => {
  const order = randomUUID()
  await ask(shop(), order)
  const other = randomUUID()
  await store.saveCapacity(other, 'q2', { network: 'mainnet' })
  await expect(shop().sell({ order, report: other, url: 'http://x/' })).rejects.toThrow('already used')
})

/** A buyer that keeps asking until it has paid. The network moves on by three ledgers every time it asks. */
async function buy(modes: Mode[], payment: Parameters<typeof pay>[0] = {}) {
  const [order, signedAt] = [randomUUID(), [] as number[]]
  const bought = await payFor({
    approve: async () => (signedAt.push(ledger), pay({ until: ledger + 12, ...payment })),
    ask: async signed => {
      ledger += 3
      return ask(shop(modes[signedAt.length - 1]), order, signed)
    },
    ledger: async () => ledger,
    pauseMs: 0,
  }).catch((error: unknown) => error as Error)
  return { bought, signedAt }
}

it('signs another approval only once the last one can never be used, and pays once', async () => {
  // Accepted and never sent, as x402's service did on 25 December 2026. The second one goes through.
  const { bought, signedAt } = await buy(['never lands', 'works'])
  expect(bought).toMatchObject({ approvals: 2, body: { transaction: `hash${settled.length}` } })
  expect(signedAt[1]! - signedAt[0]!).toBeGreaterThan(12)
  expect([different(), landed.size]).toEqual([2, 1])
})

it("says that x402's service did not send it only after it accepted three and sent none", async () => {
  const { bought, signedAt } = await buy(['never lands', 'never lands', 'never lands'])
  expect(bought).toBeInstanceOf(AppFault)
  expect(String(bought)).toBe(`Error: x402's payment service accepted our payment 3 times and never sent it. It said: ${TIMED_OUT}`)
  expect([signedAt.length, landed.size]).toEqual([3, 0])
})

it('does not try again when the payment itself is wrong', async () => {
  const { bought, signedAt } = await buy(['works'], { atoms: 1n })
  expect(bought).toEqual(new Error('the shop answered 402: the transaction does not pay the price'))
  expect(signedAt).toHaveLength(1)
})

it('shows the same approval again for as long as it could still be used', async () => {
  // The payment service may not have seen our coins yet, or be silent. A second approval now could pay twice.
  const answers = ['NOT_VALID', 'NO_ANSWER', 'NOT_VALID']
  const shown: string[] = []
  const bought = await payFor({
    approve: async () => pay({ until: 110 }),
    ask: async payment => {
      shown.push(payment)
      const code = answers.shift()
      return code ? { status: 402, body: { code, message: '' } } : { status: 200, body: { transaction: 'hash' } }
    },
    ledger: async () => 115,
    pauseMs: 0,
  })
  expect(bought.approvals).toBe(1)
  expect([shown.length, new Set(shown).size]).toEqual([4, 1])
})

it('signs again when an approval ran out before it was finished', async () => {
  const slow = new Error('Stellar simulation failed with error message: HostError: Error(Auth, InvalidInput)')
  let signed = 0
  const wallet = (late: number) => ({
    createPaymentPayload: async () => (++signed <= late ? Promise.reject(slow) : { x402Version: 2, payload: { transaction: 'x' } }),
  })
  const signAs = (late: number, longest: number) => sign(wallet(late) as never, {} as never, { longest, pause: 1 })
  expect(await signAs(2, 60_000)).toMatchObject({ payload: { transaction: 'x' } })
  expect(signed).toBe(3)
  await expect(signAs(1e9, 20)).rejects.toThrow('an approval ran out while we signed it')
})
