import { readFile } from 'node:fs/promises'
import { Account, SorobanDataBuilder, type Transaction, TransactionBuilder, scValToNative, type xdr } from '@stellar/stellar-sdk'
import { type Chain, NoAnswer, Refused, TESTNET } from '@orbit/stellar'
import { expect, it } from 'vitest'
import { type FlightOptions, type Shapes, fly } from '../src/flight.ts'
import { copy, pockets } from './pretend.ts'

const UNIT = 10_000_000n
type Order = { route: string; amount_in: bigint; min_out: bigint; nonce: bigint }
type Receipt = { route: string; credit: bigint; ledger: number }

/**
 * A small Stellar with one guard. Every trade loses half a percent. `refuse` can say no to a trade, and `lose` can let one through
 * and drop the answer, as a bad connection does.
 */
function network(refuse: (order: Order, tries: number) => Error | null = () => null, lose: (nonce: bigint) => boolean = () => false) {
  const asked: string[] = []
  const receipts: Receipt[] = []
  const undone = new Map<string, Error>()
  const tried = { simulated: 0, launched: 0, sent: 0 }
  const draft = (operation: xdr.Operation) =>
    new TransactionBuilder(new Account(copy.carrier, `${tried.sent}`), { fee: '10000', networkPassphrase: TESTNET.passphrase })
      .addOperation(operation)
      .setSorobanData(new SorobanDataBuilder().build())
      .setTimeout(60)
      .build()
  const orderIn = (tx: Transaction): Order => {
    const envelope = tx.toEnvelope()
    if (envelope.type !== 'envelopeTypeTx') throw new Error('not a trade')
    const { body } = envelope.v1.tx.operations[0]!
    if (body.type !== 'invokeHostFunction') throw new Error('not a trade')
    const { hostFunction } = body.invokeHostFunctionOp
    if (hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a trade')
    return scValToNative(hostFunction.invokeContract.args[0]!) as Order
  }
  const chain = {
    ledger: async () => 100,
    read: async (contract: string, method: string, ...args: xdr.ScVal[]) => {
      asked.push(`${contract} ${method}`)
      const given = args.map(a => scValToNative(a) as unknown)
      if (method === 'next_nonce') return BigInt(receipts.length)
      if (method === 'receipt') return receipts[Number(given[1])] ?? null
      if (method === 'quote') return ((given[1] as bigint) * 995n) / 1_000n
      throw new Error(`the flight should not ask for ${method}`)
    },
    simulate: async (_: string, operation: xdr.Operation) => {
      tried.simulated++
      return draft(operation)
    },
    launch: async (_: string, __: Transaction, operation: xdr.Operation) => {
      tried.launched++
      return draft(operation)
    },
    sign: (tx: Transaction) => ({ hash: `trip-${++tried.sent}`, validUntil: 1, bytes: tx.toXDR(), tx }),
    submit: async ({ hash, tx }: { hash: string; tx: Transaction }) => {
      const order = orderIn(tx)
      const no = refuse(order, tried.sent)
      if (no) {
        undone.set(hash, no)
        return { status: 'failed', hash, ledger: 200 + tried.sent, feePaid: 1n }
      }
      const credit = (order.amount_in * 995n) / 1_000n
      receipts.push({ route: order.route, credit, ledger: 200 + tried.sent })
      if (lose(order.nonce)) throw new NoAnswer('the connection broke')
      return { status: 'success', hash, ledger: 200 + tried.sent, feePaid: 1n, value: { credit } }
    },
    whyUndone: async (hash: string) => undone.get(hash)!,
    readTogether: async () => Promise.reject(new NoAnswer('nobody looks into it here')),
  }
  return { asked, receipts, tried, chain: chain as unknown as Chain }
}
const options = (chain: Chain, laps: number, shapes: Shapes = {}): FlightOptions => {
  return { chain, copy, carrier: pockets.carrier, amount: UNIT, shapes, another: home => home < laps }
}

it('goes round without trying each trade out first', async () => {
  const { chain, tried, receipts } = network()
  expect(await fly(options(chain, 4))).toEqual({ laps: 4 })
  expect(receipts.map(r => r.route)).toEqual(['OUT', 'HOME', 'OUT', 'HOME', 'OUT', 'HOME', 'OUT', 'HOME'])
  expect(tried).toEqual({ simulated: 2, launched: 6, sent: 8 })
})

it('stops at the first no, and points to the refused trip on Stellar', async () => {
  const { chain, receipts } = network(({ nonce }) => (nonce === 3n ? new Refused('no', 14, copy.guard) : null))
  const end = await fly(options(chain, 4))
  expect(end).toMatchObject({ leg: 'C', laps: 1, code: 14, trip: { hash: 'trip-4', ledger: 204 }, carrying: { coin: 'euro' } })
  expect(receipts).toHaveLength(3)
})

it('tries again when all the guard says is that we were slow, and then works its trade out afresh', async () => {
  for (const code of [1, 2]) {
    const { chain, tried } = network(({ nonce }, tries) => (nonce === 2n && tries === 3 ? new Refused('late', code, copy.guard) : null))
    expect(await fly(options(chain, 2))).toEqual({ laps: 2 })
    expect(tried).toMatchObject({ simulated: 3, sent: 5 })
  }
})

it('takes the same number from another contract as a real no', async () => {
  const { chain } = network(({ nonce }) => (nonce === 2n ? new Refused('no', 1, copy.pools.A) : null))
  expect(await fly(options(chain, 2))).toMatchObject({ leg: 'A', code: 1, laps: 1 })
})

it('does not pay twice when a trade got through and only the answer was lost', async () => {
  const { chain, receipts, tried } = network(undefined, nonce => nonce === 1n)
  expect(await fly(options(chain, 2))).toEqual({ laps: 2 })
  expect(receipts).toHaveLength(4)
  expect(tried.sent).toBe(4)
})

it('goes on from where the dollar is after a restart', async () => {
  const world = network(undefined, nonce => nonce === 0n)
  const tooSoon = { ...options(world.chain, 1), onPassed: () => Promise.reject(new Error('crash')) }
  world.receipts.push({ route: 'OUT', credit: 9_950_000n, ledger: 201 })
  const passed: string[] = []
  await fly({ ...tooSoon, onPassed: p => passed.push(`${p.leg} ${p.paid}`) })
  expect(passed).toEqual(['C 9950000'])
})

it('never asks who is in charge of a copy, or what that person did', async () => {
  const { chain, asked } = network(({ nonce }) => (nonce === 4n ? new Refused('no', 16, copy.guard) : null))
  await fly(options(chain, 9))
  const may = [`${copy.guard} next_nonce`, `${copy.guard} receipt`, `${copy.pools.A} quote`, `${copy.pools.C} quote`]
  expect([...new Set(asked)].filter(q => !may.includes(q))).toEqual([])
  for (const file of ['packages/blind/src/flight.ts', 'packages/blind/src/trade.ts', 'packages/routes/src/finder.ts']) {
    const code = await readFile(file, 'utf8')
    expect(code).not.toMatch(/\.\/(cards|mark|hand-over)|set_short_delivery|publicRecord|numberOf|\.boss\b/)
  }
})
