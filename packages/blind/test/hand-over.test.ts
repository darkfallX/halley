import { Address, Keypair, Transaction, TransactionBuilder, Account, SorobanDataBuilder, type xdr } from '@stellar/stellar-sdk'
import { type Chain, TESTNET } from '@orbit/stellar'
import { expect, it } from 'vitest'
import { CARDS } from '../src/cards.ts'
import { OPEN_SECONDS, handOver, prepareCards } from '../src/hand-over.ts'
import { copy, pockets } from './pretend.ts'

const READS = 300
/** A network that lets any call through, and keeps what was sent to it. */
function network() {
  const sent: xdr.Operation[] = []
  const chain = {
    simulate: async (source: string, operation: xdr.Operation) =>
      new TransactionBuilder(new Account(source, '7'), { fee: '10000', networkPassphrase: TESTNET.passphrase })
        .addOperation(operation)
        .setSorobanData(new SorobanDataBuilder().setResources(1_000, READS, 200).setResourceFee('5000').build())
        .setTimeout(60)
        .build(),
    sendClassic: async (_: unknown, operations: xdr.Operation[]) => {
      sent.push(...operations)
      return { hash: 'over', ledger: 55 }
    },
    notBefore: () => {},
    numberOf: async () => 41n,
  }
  return { sent, chain: chain as unknown as Chain }
}
const until = Math.floor(Date.now() / 1_000) + OPEN_SECONDS
const parts = (bytes: string) => {
  const envelope = new Transaction(bytes, TESTNET.passphrase).toEnvelope()
  if (envelope.type !== 'envelopeTypeTx' || envelope.v1.tx.ext.type !== 'sorobanData') throw new Error('not a contract call')
  return { tx: envelope.v1.tx, data: envelope.v1.tx.ext.sorobanData, signatures: envelope.v1.signatures }
}

it('gives the visitor all cards at once, unsigned, and only one of them can ever count', async () => {
  const { chain } = network()
  const over = await handOver(chain, copy, pockets.boss, await prepareCards(chain, copy), Keypair.random().publicKey(), until)
  expect(over.cards.map(c => c.card)).toEqual(CARDS.map(c => c.id))
  expect(new Set(over.cards.map(c => c.hash)).size).toBe(CARDS.length)
  for (const { unsigned, hash } of over.cards) {
    const { tx, signatures } = parts(unsigned)
    expect(signatures).toEqual([])
    expect(tx.seqNum).toBe(42n)
    expect(new Transaction(unsigned, TESTNET.passphrase).timeBounds!.maxTime).toBe(`${until}`)
    expect(new Transaction(unsigned, TESTNET.passphrase).source).toBe(copy.boss)
    expect(Buffer.from(new Transaction(unsigned, TESTNET.passphrase).hash()).toString('hex')).toBe(hash)
  }
})

it('takes our own key off in the same transaction that puts the visitor in charge', async () => {
  const { chain, sent } = network()
  const visitor = Keypair.random()
  await handOver(chain, copy, pockets.boss, {}, visitor.publicKey(), until)
  expect(sent).toHaveLength(1)
  const { body } = sent[0]!
  if (body.type !== 'setOptions') throw new Error('expected one change of keys')
  expect(body.setOptionsOp.masterWeight).toBe(0)
  expect(body.setOptionsOp.signer?.weight).toBe(1)
  expect(body.setOptionsOp.signer?.key.toXDR('hex')).toContain(Buffer.from(visitor.rawPublicKey()).toString('hex'))
})

it('leaves room for the key that is added later, which some cards have to read', async () => {
  const cards = await prepareCards(network().chain, copy)
  for (const bytes of Object.values(cards)) expect(parts(bytes).data.resources.diskReadBytes).toBeGreaterThanOrEqual(READS + 44)
})

it('has no card that can touch anything outside its own copy', () => {
  const own = new Set([copy.pools.A, copy.pools.C, ...copy.prices, copy.coins.usd, copy.coins.eur])
  const called = CARDS.map(card => {
    const { body } = card.act(copy)
    if (body.type !== 'invokeHostFunction') throw new Error('not a contract call')
    const { hostFunction } = body.invokeHostFunctionOp
    if (hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call')
    return Address.fromScAddress(hostFunction.invokeContract.contractAddress).toString()
  })
  expect(called.filter(contract => !own.has(contract))).toEqual([])
  expect(new Set(called)).toEqual(own)
})
