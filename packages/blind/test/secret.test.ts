import { Account, Keypair, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { accountOf, newKey, signCard } from '@orbit/sdk'
import { TESTNET, hashOf } from '@orbit/stellar'
import { expect, it } from 'vitest'
import { CARDS, CHEAT } from '../src/cards.ts'
import { playedIn } from '../src/mark.ts'
import { copy } from './pretend.ts'

/** A break as our server prepares it: the call, and once more the same call in the permission that goes with it. */
function prepared(id: string) {
  const operation = CARDS.find(c => c.id === id)!.act(copy)
  if (operation.body.type !== 'invokeHostFunction') throw new Error('not a call')
  const { hostFunction } = operation.body.invokeHostFunctionOp
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a call')
  const rootInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(hostFunction.invokeContract),
    subInvocations: [],
  })
  const auth = [
    new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation }),
  ]
  const tx = new TransactionBuilder(new Account(copy.boss, '7'), { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.invokeHostFunction({ func: hostFunction, auth }))
    .setSorobanData(new SorobanDataBuilder().build())
    .setTimeout(60)
    .build()
  return { card: id, hash: hashOf(tx), unsigned: tx.toXDR() }
}
const read = (bytes: string) => new Transaction(bytes, TESTNET.passphrase)

it('writes a public key the way Stellar does', () => {
  for (let n = 0; n < 50; n++) {
    const pair = Keypair.random()
    expect(accountOf(pair.rawPublicKey())).toBe(pair.publicKey())
  }
})

it('signs every prepared break so that Stellar takes the signature', async () => {
  const key = await newKey()
  for (const { id } of CARDS) {
    const card = prepared(id)
    const { hash, signed } = await signCard(card, key, null)
    const tx = read(signed)
    expect([hash, hashOf(tx)]).toEqual([card.hash, card.hash])
    expect(Keypair.fromPublicKey(key.account).verify(tx.hash(), Buffer.from(tx.signatures[0]!.signature.toXDR()).subarray(4))).toBe(true)
  }
})

it('writes the size of a cheat into the transaction, which we only learn from Stellar', async () => {
  const key = await newKey()
  for (const size of [1, CHEAT.least, 2_345, CHEAT.most]) {
    const card = prepared('pool-c-pays-less')
    const { hash, signed } = await signCard(card, key, size)
    expect(hash).not.toBe(card.hash)
    expect(hashOf(read(signed))).toBe(hash)
    const seen = playedIn(copy, [{ hash, ledger: 9, successful: true, created_at: '', envelope_xdr: signed }])
    expect(seen).toMatchObject({ card: 'pool-c-pays-less', short: size })
  }
})

it('refuses to sign what does not match its own fingerprint, or is no cheat', async () => {
  const key = await newKey()
  await expect(signCard({ ...prepared('pool-a-empty'), hash: 'a'.repeat(64) }, key, null)).rejects.toThrow('did not sign')
  await expect(signCard(prepared('pool-a-empty'), key, 2_000)).rejects.toThrow('did not sign')
})
