import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Chain, TESTNET } from '../src/index.ts'

const NOW = Date.parse('2026-12-25T04:45:39Z')
const me = Keypair.random()
const build = () =>
  new TransactionBuilder(new Account(me.publicKey(), '7'), { fee: '10000', networkPassphrase: TESTNET.passphrase }).setTimeout(60)
/** Everything a transaction says, except until when it is good. */
function said(of: Transaction) {
  const envelope = of.toEnvelope()
  if (envelope.type !== 'envelopeTypeTx') throw new Error('not a plain transaction')
  const { sourceAccount, fee, seqNum, memo, operations, ext } = envelope.v1.tx
  return { sourceAccount, fee, seqNum, memo, operations, ext }
}

beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => void vi.useRealTimers())

// Twice on 25 Dec 2026 the test network took 38 and 73 seconds to answer while a private payment was being prepared.
// Its 60 seconds were already running, so it was sent too late, and the whole trip was dropped.
it.each([
  [
    'an app call',
    () =>
      build()
        .addOperation(Operation.extendFootprintTtl({ extendTo: 500 }))
        .setSorobanData(new SorobanDataBuilder().setResources(1_000, 200, 30).setResourceFee(4_321n).build())
        .build(),
    { ext: { type: 'sorobanData', sorobanData: { resourceFee: 4_321n } } },
  ],
  [
    'an ordinary payment',
    () =>
      build()
        .addOperation(Operation.payment({ destination: me.publicKey(), asset: Asset.native(), amount: '1' }))
        .addOperation(Operation.manageData({ name: 'n', value: 'x' }))
        .addMemo(Memo.text('one dollar'))
        .build(),
    { memo: { type: 'memoText' }, fee: 20_000 },
  ],
])('gives %s its whole minute, however long the network took while it was being prepared', (_, make, holds) => {
  const draft = make()
  vi.setSystemTime(NOW + 73_000)
  const signed = new Chain({} as rpc.Server).sign(draft, me)
  expect(signed.validUntil).toBe((NOW + 73_000) / 1_000 + 60)
  const tx = TransactionBuilder.fromXDR(signed.bytes, TESTNET.passphrase) as Transaction
  expect(Number(tx.timeBounds!.maxTime)).toBe(signed.validUntil)
  expect(said(draft)).toMatchObject(holds)
  expect(said(tx)).toEqual(said(draft))
  expect(tx.signatures.map(s => me.verify(tx.hash(), s.signature))).toEqual([true])
  expect(Buffer.from(tx.hash()).toString('hex')).toBe(signed.hash)
})
