import { type Chain, Refused, type Signed, address, bytes, call, i128, restamp, signedAs, struct, symbol, u32 } from '@orbit/stellar'
import type { Keypair } from '@stellar/stellar-sdk'
import { type Copy, HUNDRED, type Office } from './copy.ts'
import { type Leg, accept, orderOf, sceneOf, throughGuard } from './trade.ts'

const REPORT_LIFE = 17_280
const LEDGER_SECONDS = 5

/** The same payment of 100, signed twice: once through our guard, and once straight to the pool. */
export type SignedEarly = Record<Leg, { guarded: Signed; direct: Signed }> & {
  /** What a careful dry run said at that moment: what each pool promised for the 100, and what would arrive. */
  checked: Record<Leg, { promised: string; arrives: string }>
}

/**
 * A payer checks both pools as well as anybody can, finds nothing wrong, and signs. What happens to a payment that was fine when it
 * was checked, and is on its way when a pool changes? A check cannot answer that. These payments can.
 */
export async function signEarly(chain: Chain, copy: Copy, payer: Keypair, until: number): Promise<SignedEarly> {
  const [from, ledger] = await Promise.all([chain.numberOf(copy.payer), chain.ledger()])
  const expires = ledger + Math.ceil((until - Date.now() / 1_000) / LEDGER_SECONDS)
  const me = address(copy.payer)
  const one = async (leg: Leg, skip: bigint) => {
    const scene = sceneOf(copy, leg, HUNDRED, copy.payer)
    const [pays, amount] = [address(scene.pays.id), i128(HUNDRED)]
    const { value, moves } = await chain.rehearse(scene.pool.id, 'swap', me, pays, amount, i128(0n), me)
    const minOut = accept(value as bigint)
    const [guarded, direct] = await Promise.all([
      chain.simulate(copy.payer, throughGuard({ scene, minOut, nonce: 0n, expires })),
      chain.simulate(copy.payer, call(scene.pool.id, 'swap', me, pays, amount, i128(minOut), me)),
    ])
    const sign = (draft: typeof direct, n: bigint) => {
      const tx = restamp(draft, { until, from, number: from + n })
      tx.sign(payer)
      return signedAs(tx)
    }
    const arrives = moves.filter(m => m.coin === scene.gets.id && m.to === copy.payer).reduce((sum, m) => sum + m.amount, 0n)
    return {
      signed: { guarded: sign(guarded, skip + 1n), direct: sign(direct, skip + 2n) },
      checked: { promised: `${value as bigint}`, arrives: `${arrives}` },
    }
  }
  const [a, c] = await Promise.all([one('A', 0n), one('C', 2n)])
  return { A: a.signed, C: c.signed, checked: { A: a.checked, C: c.checked } }
}

/** `got` is what arrived for the 100. Null when Stellar undid the payment, and the payer kept all of it. */
export type Paid = { hash: string; ledger: number; got: string | null; code: number | null }

/** Sends what was signed before the break. First through our guard, then straight to the pool. */
export async function payNow(chain: Chain, copy: Copy, leg: Leg, early: SignedEarly) {
  const { gets } = sceneOf(copy, leg, HUNDRED, copy.payer)
  const send = async (signed: Signed): Promise<Paid | null> => {
    const outcome = await chain.submit(signed)
    if (outcome.status === 'expired') return null
    const { hash, ledger } = outcome
    if (outcome.status === 'failed') {
      const why = await chain.whyUndone(hash)
      return { hash, ledger, got: null, code: why instanceof Refused ? (why.code ?? null) : null }
    }
    const { moves } = await chain.tripOf(hash)
    const got = moves.filter(m => m.coin === gets.id && m.to === copy.payer).reduce((sum, m) => sum + m.amount, 0n)
    return { hash, ledger, got: `${got}`, code: null }
  }
  const guarded = await send(early[leg].guarded)
  return { guarded, direct: await send(early[leg].direct) }
}

/**
 * Tells other contracts how the dollar's last lap ended. `digest` is the fingerprint of our answer, so nobody can change it
 * afterwards. One reporter after the other: the second one publishes it, and touches other data than the first.
 */
export async function tell(
  chain: Chain,
  office: Office,
  copy: Copy,
  lap: { home: boolean; ledger: number; amount: bigint; digest: string },
  turn = 0,
): Promise<{ hash: string; ledger: number }> {
  const news = struct({
    route: symbol(copy.routes.out),
    max_amount: i128(lap.amount),
    health: u32(lap.home ? 1 : 2),
    measured_ledger: u32(lap.ledger),
    expires_ledger: u32(lap.ledger + REPORT_LIFE),
    digest: bytes(lap.digest),
  })
  const two = [0, 1].map(n => office.reporters[(turn + n) % office.reporters.length]!)
  let last = { hash: '', ledger: 0 }
  for (const r of two) {
    const { hash, ledger } = await chain.send(r, call(office.registry, 'report', address(r.publicKey()), news))
    last = { hash, ledger }
  }
  return last
}

/** A treasury contract is told to trade 100. It reads the last lap itself, and writes its decision on Stellar. */
export async function askTreasury(chain: Chain, office: Office, copy: Copy) {
  const scene = sceneOf(copy, 'A', HUNDRED, copy.treasury)
  const [quote, nonce, ledger] = (await Promise.all([
    chain.read(scene.pool.id, 'quote', address(scene.pays.id), i128(HUNDRED)),
    chain.read(copy.guard, 'next_nonce', address(copy.treasury)),
    chain.ledger(),
  ])) as [bigint, bigint, number]
  const order = orderOf({ scene, minOut: accept(quote), nonce, expires: ledger + 20 })
  const done = await chain.send(office.treasurer, call(copy.treasury, 'trade', order))
  const [said, code = 0] = done.value as [string, number?]
  return { hash: done.hash, ledger: done.ledger, traded: said === 'Accepted', code }
}
