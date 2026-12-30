import { type Bench, units } from '@orbit/lab'
import { raiseMinimum, swapInside } from '@orbit/sdk'
import { type Signed, TESTNET, address, call, i128, list, u64 } from '@orbit/stellar'
import { Address, type Transaction, TransactionBuilder } from '@stellar/stellar-sdk'

/** One real swap that somebody else made, with what its pool held just before. */
export type RealCase = { paid: string; got: string; minimum: string; pool: { in: string; out: string } }
export type Sent = { tx: string; ended: 'paid' | 'cancelled'; arrived: string }
export type Raised = Sent & { least: string; code: number | null }

/** A new pool that holds what the real one held, and somebody with the money to pay. */
export async function setUp(b: Bench, s: RealCase, pays: 'eur' | 'usd' = 'eur') {
  // Our two test coins stand in for the coins of the real swap: one for what was paid, the other for what was bought.
  const [gets, out, into] = [pays === 'eur' ? 'usd' : 'eur', BigInt(s.pool.out), BigInt(s.pool.in)] as const
  const { router } = await (pays === 'eur' ? b.soroswap(out, into) : b.soroswap(into, out))
  const payer = await b.account('the payer', { [pays]: BigInt(s.paid) })
  const me = payer.publicKey()
  const swap = () =>
    call(
      router,
      'swap_exact_tokens_for_tokens',
      i128(BigInt(s.paid)),
      i128(BigInt(s.minimum)),
      list([address(b[pays]), address(b[gets])]),
      address(me),
      u64(BigInt(Math.floor(Date.now() / 1_000) + 300)),
    )
  const draft = (await b.chain.simulate(me, swap())).toXDR()
  // The very code that a wallet would use. Here it also has to know the coins and the exchange that were made for this test.
  const id = (contract: string) => Buffer.from(new Address(contract).toBuffer()).toString('hex')
  const known = { coins: { [id(b.eur)]: 'EURC', [id(b.usd)]: 'USDC' }, routers: { [id(router)]: 'Soroswap' } } as const
  const raise = (wanted: string) => {
    const least = BigInt(wanted) > BigInt(s.minimum) ? wanted : s.minimum
    const better = raiseMinimum(draft, least, known)
    if (swapInside(better, known).minimum !== least) throw new Error('the least was not raised')
    return { better, least }
  }
  const send = async (envelope: string): Promise<Sent & { signed: Signed }> => {
    const before = await b.holds(me)
    const signed = b.chain.sign(TransactionBuilder.fromXDR(envelope, TESTNET.passphrase) as Transaction, payer)
    const outcome = await b.chain.submit(signed)
    if (outcome.status === 'expired') throw new Error('Stellar never picked it up')
    const after = await b.holds(me)
    const arrived = after[gets] - before[gets]
    // Cancelled means that everything is where it was.
    if (outcome.status === 'failed' && (arrived || after[pays] !== before[pays])) throw new Error('money moved in a cancelled swap')
    return { tx: signed.hash, ended: outcome.status === 'success' ? 'paid' : 'cancelled', arrived: units(arrived), signed }
  }
  const sendRaised = async (wanted: string): Promise<Raised> => {
    const { better, least } = raise(wanted)
    const { signed, ...sent } = await send(better)
    const code = sent.ended === 'cancelled' ? ((await b.chain.failureCode(signed.hash)) ?? null) : null
    return { ...sent, least: units(BigInt(least)), code }
  }
  return { router, payer: me, swap, send, sendRaised }
}
