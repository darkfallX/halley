import { Account, Keypair, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, type rpc, xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { Chain, Refused, TESTNET, address, call, hashOf, i128, restamp, tripIn } from '../src/index.ts'

/**
 * ba2c030bfb49… on the test network, 25 December 2026. Somebody had told this pool to pay 7.42% less, in secret. Our guard
 * undid the trade, and Stellar still wrote down all that happened before. These are the parts that matter.
 */
const CHEATED = [
  'AAAAAAAAAAAAAAAB3YFapgOtbaxqr2KZhu5iUpbUKm7OePkwIqOxjODyzFsAAAACAAAAAAAAAAIAAAAPAAAACWZuX3JldHVybgAAAAAAAA8AAAAGbGF0ZXN0AAAAAAARAAAAAQAAAAIAAAAPAAAABXByaWNlAAAAAAAACgAAAAAAAAAAAAAAAACYloAAAAAPAAAACXRpbWVzdGFtcAAAAAAAAAUAAAAAay73cg==',
  'AAAAAAAAAAAAAAABpyMpdALzw1JA1c5Y+ELX3PLl8+RzcPS5VaT9Qj7g3joAAAACAAAAAAAAAAIAAAAPAAAACWZuX3JldHVybgAAAAAAAA8AAAAGbGF0ZXN0AAAAAAARAAAAAQAAAAIAAAAPAAAABXByaWNlAAAAAAAACgAAAAAAAAAAAAAAAACYloAAAAAPAAAACXRpbWVzdGFtcAAAAAAAAAUAAAAAay73cg==',
  'AAAAAAAAAAAAAAABfk4SDSxJkZGEuBxPh2wMFKEQ5IVAsDYMUiKAqHCwE6oAAAACAAAAAAAAAAIAAAAPAAAACWZuX3JldHVybgAAAAAAAA8AAAAFcXVvdGUAAAAAAAAKAAAAAAAAAAAAAAAAAJfRtw==',
  'AAAAAAAAAAAAAAABPTvw1882SJYwj8dYi6rE/mUgOs1lYuGXd/lA40Rz1soAAAABAAAAAAAAAAQAAAAPAAAACHRyYW5zZmVyAAAAEgAAAAAAAAAA/ag0y5SsfwjRP2KdFIcDeFqUeDTboRN2K04NF9kKX/kAAAASAAAAAX5OEg0sSZGRhLgcT4dsDBShEOSFQLA2DFIigKhwsBOqAAAADgAAAD5PRFVTRDpHRFhHSEFFRDJUV1NEVklZWjJMSVJORVdISFJCT1BVMllKU09PUE5VR043VkNOTUc1QkxORTYzVAAAAAAACgAAAAAAAAAAAAAAAACYloA=',
  'AAAAAAAAAAAAAAABF3E648J1Am904yEPLLGKKrFlbnx3C5tcgN+4p0KgNXQAAAABAAAAAAAAAAQAAAAPAAAACHRyYW5zZmVyAAAAEgAAAAF+ThINLEmRkYS4HE+HbAwUoRDkhUCwNgxSIoCocLATqgAAABIAAAAAAAAAAP2oNMuUrH8I0T9inRSHA3halHg026ETditODRfZCl/5AAAADgAAAD5PREVVUjpHRFhHSEFFRDJUV1NEVklZWjJMSVJORVdISFJCT1BVMllKU09PUE5VR043VkNOTUc1QkxORTYzVAAAAAAACgAAAAAAAAAAAAAAAACMjeA=',
  'AAAAAAAAAAAAAAABfk4SDSxJkZGEuBxPh2wMFKEQ5IVAsDYMUiKAqHCwE6oAAAACAAAAAAAAAAIAAAAPAAAACWZuX3JldHVybgAAAAAAAA8AAAAEc3dhcAAAAAoAAAAAAAAAAAAAAAAAl9G3',
  'AAAAAAAAAAAAAAABLnJ4BAwBmyz+QmIueEns8zK6WIJ1VbQML8OUt6i1y8oAAAACAAAAAAAAAAIAAAAPAAAABWVycm9yAAAAAAAAAgAAAAAAAAAQAAAADgAAADZlc2NhbGF0aW5nIE9rKFNjRXJyb3JUeXBlOjpDb250cmFjdCkgZnJhbWUtZXhpdCB0byBFcnIAAA==',
]
const events = CHEATED.map(e => xdr.DiagnosticEvent.fromXDR(e, 'base64'))
const POOL = 'CB7E4EQNFREZDEMEXAOE7B3MBQKKCEHEQVALANQMKIRIBKDQWAJ2VWPT'
const OWNER = 'GD62QNGLSSWH6CGRH5RJ2FEHAN4FVFDYGTN2CE3WFNHA2F6ZBJP7SZQJ'

it('reads from a refused trade what was promised and what arrived', () => {
  const { moves, answers } = tripIn(events)
  expect(answers.filter(a => a.by === POOL)).toEqual([
    { by: POOL, method: 'quote', value: 9_949_623n },
    { by: POOL, method: 'swap', value: 9_949_623n },
  ])
  expect(moves.map(({ from, to, amount }) => ({ from, to, amount }))).toEqual([
    { from: OWNER, to: POOL, amount: 10_000_000n },
    { from: POOL, to: OWNER, amount: 9_211_360n },
  ])
  expect(new Set(moves.map(m => m.coin)).size).toBe(2)
})

it('hands the whole trip on with the refusal', async () => {
  const server = {
    getTransaction: async () => ({ status: 'FAILED', latestLedger: 1, ledger: 1, diagnosticEventsXdr: events }),
  }
  const why = await new Chain(server as unknown as rpc.Server).whyUndone('ba2c030b')
  expect(why).toBeInstanceOf(Refused)
  expect((why as Refused).code).toBe(16)
  expect((why as Refused).trip).toEqual(tripIn(events))
})

const me = Keypair.random()
const other = Keypair.random().publicKey()
const pay = (amount: bigint) => call(POOL, 'transfer', address(me.publicKey()), address(other), i128(amount))
const entry = (account: string) =>
  xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(account).xdrPublicKey() }))
const draft = (number: string, operation = pay(1n), ...touches: xdr.LedgerKey[]) =>
  new TransactionBuilder(new Account(me.publicKey(), number), { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(operation)
    .setSorobanData(new SorobanDataBuilder().setFootprint([], touches).setResources(7, 8, 9).setResourceFee('10').build())
    .setTimeout(60)
    .build()
const inside = (tx: Transaction) => {
  const envelope = tx.toEnvelope()
  if (envelope.type !== 'envelopeTypeTx') throw new Error('expected a plain transaction')
  return envelope.v1.tx
}

it('sends a call like one that worked before, without asking whether it works this time', async () => {
  const asked: string[] = []
  const server = {
    getLedgerEntries: async () => ({ latestLedger: 1, entries: [{ val: { type: 'account', value: { seqNum: 41n } } }] }),
    simulateTransaction: async () => asked.push('simulate'),
  }
  const before = draft('7', pay(1n), entry(me.publicKey()), entry(other))
  const somebody = Keypair.random().publicKey()
  const chain = new Chain(server as unknown as rpc.Server)
  const next = inside(await chain.launch(me.publicKey(), before, pay(2n), [[entry(other), entry(somebody)]]))
  expect(asked).toEqual([])
  expect(next.seqNum).toBe(42n)
  expect(next.operations[0]!.toXDR('hex')).toBe(pay(2n).toXDR('hex'))
  if (next.ext.type !== 'sorobanData') throw new Error('it lost what it may touch')
  const { resources, resourceFee } = next.ext.sorobanData
  expect(resources.footprint.readWrite.map(k => k.toXDR('hex'))).toEqual([me.publicKey(), somebody].map(a => entry(a).toXDR('hex')))
  expect([resources.instructions, resources.diskReadBytes, resources.writeBytes, resourceFee]).toEqual([7, 8, 9, 10n])
})

it('changes the number and the deadline of a transaction, and nothing else', () => {
  const old = draft('7')
  old.sign(me)
  const next = restamp(old, { until: 1_900_000_000, number: 99n, extraBid: 50 })
  expect(next.signatures).toEqual([])
  expect(next.timeBounds).toEqual({ minTime: '0', maxTime: '1900000000' })
  const [was, is] = [inside(old), inside(next)]
  expect([is.seqNum, is.fee - was.fee]).toEqual([99n, 50])
  expect(is.operations[0]!.toXDR('hex')).toBe(was.operations[0]!.toXDR('hex'))
  expect(is.ext.toXDR('hex')).toBe(was.ext.toXDR('hex'))
  expect(hashOf(next)).not.toBe(hashOf(old))
})

it('can sign for a number that comes later, so that a payment still counts if the one before it does not', () => {
  const next = restamp(draft('7', Operation.bumpSequence({ bumpTo: '1' })), { until: 1_900_000_000, number: 12n, from: 9n })
  expect(next.minAccountSequence).toBe('9')
  expect(next.sequence).toBe('12')
  expect(new Transaction(next.toXDR(), TESTNET.passphrase).minAccountSequence).toBe('9')
})
