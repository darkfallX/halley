import { Account, Keypair, StrKey, TransactionBuilder, type xdr } from '@stellar/stellar-sdk'
import { TESTNET } from '@orbit/stellar'
import type { Copy } from '../src/index.ts'

const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n))
export const pockets = { boss: Keypair.random(), carrier: Keypair.random(), payer: Keypair.random() }
/** A copy that is nowhere on Stellar. Its addresses are well formed, and that is all these tests need. */
export const copy: Copy = {
  id: 'pretend',
  boss: pockets.boss.publicKey(),
  carrier: pockets.carrier.publicKey(),
  payer: pockets.payer.publicKey(),
  coins: { usd: contract(1), eur: contract(2) },
  pools: { A: contract(3), C: contract(4) },
  prices: [contract(5), contract(6)],
  policy: contract(7),
  guard: contract(8),
  treasury: contract(9),
  routes: { out: 'OUT', home: 'HOME' },
}
/** A transaction as Stellar's public record would show it. */
export const envelope = (...operations: xdr.Operation[]) => {
  const builder = new TransactionBuilder(new Account(copy.boss, '7'), { fee: '100', networkPassphrase: TESTNET.passphrase }).setTimeout(60)
  for (const operation of operations) builder.addOperation(operation)
  return builder.build().toXDR()
}
