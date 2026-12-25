import { Keypair, Operation, type rpc, xdr } from '@stellar/stellar-sdk'
import { expect, it, vi } from 'vitest'
import { Chain, Refused } from '../src/index.ts'

const me = Keypair.random()
const account = { val: { type: 'account', value: { seqNum: 7n } } }
const CODES = { txTooLate: '9', txBadSeq: '7', txBadAuth: '6', txNoAccount: '4' }
const answer = (type: keyof typeof CODES) => ({
  status: 'ERROR',
  errorResult: xdr.TransactionResult.fromXDR(`AAAAAAAAAGT////${CODES[type]}AAAAAA==`, 'base64'),
})
/** Turns the first transaction away with `first`, takes the rest, and knows only the transactions that landed. */
function network(first: ReturnType<typeof answer> | null, firstLanded: boolean, ledger = () => 9) {
  const sent: string[] = []
  const landed = new Set<string>()
  const server = {
    getLedgerEntries: async () => ({ latestLedger: ledger(), entries: [account] }),
    sendTransaction: async (tx: { hash(): Uint8Array }) => {
      const hash = Buffer.from(tx.hash()).toString('hex')
      sent.push(hash)
      if (sent.length > 1 || firstLanded) landed.add(hash)
      return first && sent.length === 1 ? first : { status: 'PENDING' }
    },
    getTransaction: async (hash: string) =>
      landed.has(hash)
        ? { status: 'SUCCESS', ledger: 5, resultXdr: { feeCharged: 100n } }
        : { status: 'NOT_FOUND', latestLedgerCloseTime: Math.floor(Date.now() / 1000) + 3_600 },
  }
  return { chain: new Chain(server as unknown as rpc.Server), sent }
}
let n = 0
const pay = (chain: Chain) => chain.sendClassic([me], [Operation.manageData({ name: `n${n++}`, value: 'x' })])

it('sends a new transaction only after the late one is proven dead', async () => {
  const { chain, sent } = network(answer('txTooLate'), false)
  expect((await pay(chain)).ledger).toBe(5)
  expect(sent).toHaveLength(2)
})

it('does not pay again when the late one had landed after all', async () => {
  const { chain, sent } = network(answer('txTooLate'), true)
  expect((await pay(chain)).hash).toBe(sent[0])
  expect(sent).toHaveLength(1)
})

it('sends the same transaction again when the network drops it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 400 })
  try {
    const { chain, sent } = network(null, false)
    await pay(chain)
    expect(sent).toHaveLength(2)
    expect(sent[1]).toBe(sent[0])
  } finally {
    vi.useRealTimers()
  }
})

it('gives the same transaction to the other provider too when the first one took it and lost it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 400 })
  try {
    const [took, given]: [string[], string[]] = [[], []]
    const hashOf = (tx: { hash(): Uint8Array }) => Buffer.from(tx.hash()).toString('hex')
    const first = {
      getLedgerEntries: async () => ({ latestLedger: 9, entries: [account] }),
      sendTransaction: async (tx: { hash(): Uint8Array }) => (took.push(hashOf(tx)), { status: 'PENDING' }),
      getTransaction: async (hash: string) =>
        given.includes(hash)
          ? { status: 'SUCCESS', ledger: 5, resultXdr: { feeCharged: 100n } }
          : { status: 'NOT_FOUND', latestLedgerCloseTime: Math.floor(Date.now() / 1000), oldestLedgerCloseTime: 0 },
    }
    const other = {
      sendTransaction: async (tx: { hash(): Uint8Array }) => {
        given.push(hashOf(tx))
        throw new Error('it landed, and the answer was lost')
      },
    }
    const chain = new Chain(first as unknown as rpc.Server, other as unknown as rpc.Server)
    expect((await pay(chain)).ledger).toBe(5)
    // One payment, not two: both servers were given the same one.
    expect(new Set([...took, ...given]).size).toBe(1)
    expect(given).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

it('sends the same transaction again when a machine that lags behind does not know the account yet', async () => {
  const { chain, sent } = network(answer('txNoAccount'), false)
  expect((await pay(chain)).ledger).toBe(5)
  expect(sent).toHaveLength(2)
  expect(sent[1]).toBe(sent[0])
})

it('does not call a payment refused when its number was used up by its own first try', async () => {
  const { chain, sent } = network(answer('txBadSeq'), true)
  expect((await pay(chain)).hash).toBe(sent[0])
  expect(new Set(sent).size).toBe(1)
})

it('names any other rejection and does not try again', async () => {
  const { chain, sent } = network(answer('txBadAuth'), false)
  await expect(pay(chain)).rejects.toThrow(/txBadAuth/)
  await expect(pay(network(answer('txBadAuth'), false).chain)).rejects.toBeInstanceOf(Refused)
  expect(sent).toHaveLength(1)
})

it('never uses an answer from before its own last transaction', async () => {
  let asked = 0
  // The second read lands on a machine that is still at ledger 3. Our payment was in ledger 5.
  const { chain, sent } = network(null, true, () => [9, 3, 3, 6][asked++] ?? 6)
  await pay(chain)
  expect(chain.seen).toBe(5)
  await pay(chain)
  expect([sent.length, asked]).toEqual([2, 4])
})
