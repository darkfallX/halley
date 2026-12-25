import { type Chain, TESTNET, hashOf, restamp } from '@orbit/stellar'
import { type Keypair, Operation, Transaction, xdr } from '@stellar/stellar-sdk'
import { CARDS } from './cards.ts'
import type { Copy } from './copy.ts'

/** A break that only the visitor can sign. `hash` is what they sign, and what Stellar will call it if they send it. */
export type Prepared = { card: string; hash: string; unsigned: string }
export type HandedOver = { hash: string; ledger: number; cards: Prepared[]; until: string }

/** How long the cards of one copy can be played. */
export const OPEN_SECONDS = 600
/** Nobody can raise a visitor's bid later, so theirs is higher than ours. It is test money. */
const EXTRA_BID = 90_000
/** Adding the visitor's key makes the account's own entry longer, and some cards read it. */
const ROOM_FOR_A_KEY = 200

/** Every card of a copy, worked out before anybody asks for it. So nothing can go wrong with one after the copy is given away. */
export async function prepareCards(chain: Chain, copy: Copy): Promise<Record<string, string>> {
  const drafts = await Promise.all(CARDS.map(async card => [card.id, roomier(await chain.simulate(copy.boss, card.act(copy))).toXDR()]))
  return Object.fromEntries(drafts)
}

function roomier(draft: Transaction): Transaction {
  const envelope = draft.toEnvelope()
  if (envelope.type !== 'envelopeTypeTx' || envelope.v1.tx.ext.type !== 'sorobanData') throw new Error('a card must be a contract call')
  const { tx } = envelope.v1
  const { ext, resourceFee, resources } = envelope.v1.tx.ext.sorobanData
  const { footprint, instructions, diskReadBytes, writeBytes } = resources
  const more = new xdr.SorobanResources({ footprint, instructions, diskReadBytes: diskReadBytes + ROOM_FOR_A_KEY, writeBytes })
  const data = new xdr.SorobanTransactionData({ ext, resourceFee, resources: more })
  const { sourceAccount, fee, seqNum, cond, memo, operations } = tx
  const roomy = new xdr.Transaction({ sourceAccount, fee, seqNum, cond, memo, operations, ext: xdr.TransactionExt.sorobanData(data) })
  return new Transaction(
    xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx: roomy, signatures: [] })),
    TESTNET.passphrase,
  )
}

/**
 * Puts the visitor in charge of a copy, and nobody else. In one transaction their key is added and ours loses its weight, so from
 * then on Stellar itself refuses us. The cards all carry the account's next number, so only one of them can ever count.
 */
export async function handOver(
  chain: Chain,
  copy: Copy,
  boss: Keypair,
  cards: Record<string, string>,
  visitor: string,
  until: number,
): Promise<HandedOver> {
  const done = await chain.sendClassic(
    [boss],
    [Operation.setOptions({ signer: { ed25519PublicKey: visitor, weight: 1 }, masterWeight: 0 })],
  )
  chain.notBefore(done.ledger)
  const number = (await chain.numberOf(copy.boss)) + 1n
  return {
    hash: done.hash,
    ledger: done.ledger,
    until: new Date(until * 1_000).toISOString(),
    cards: Object.entries(cards).map(([card, bytes]) => {
      const tx = restamp(new Transaction(bytes, TESTNET.passphrase), { until, number, extraBid: EXTRA_BID })
      return { card, hash: hashOf(tx), unsigned: tx.toXDR() }
    }),
  }
}
