import { type Finding, whatBroke } from '@orbit/routes'
import { type Chain, Refused, TESTNET, address, i128, u64 } from '@orbit/stellar'
import { type Keypair, Transaction } from '@stellar/stellar-sdk'
import type { Copy } from './copy.ts'
import { type Leg, accept, receiptKey, sceneOf, throughGuard } from './trade.ts'

/** What the guard says when we were slow, or two orders of ours crossed. It says nothing about the route. */
const OUR_DOING = [1, 2]
const TRIES = 5
const ORDER_LEDGERS = 20

/** What the dollar did on one leg. */
export type Passed = { leg: Leg; lap: number; hash: string; ledger: number; paid: string; received: string }
/** Where and why it stopped. `trip` is the refused trip itself, which Stellar ran and then undid. */
export type Stopped = {
  leg: Leg
  trip: { hash: string; ledger: number } | null
  code: number | null
  finding: Finding
  laps: number
  carrying: { coin: 'dollar' | 'euro'; amount: string }
}
/** A trade that worked before, as text, with its number. Like this the next one needs no try-out. */
export type Shapes = Partial<Record<Leg, { bytes: string; nonce: string }>>

export type FlightOptions = {
  chain: Chain
  copy: Copy
  carrier: Keypair
  amount: bigint
  /** Kept up to date as it flies. While a leg has none, its next trade is tried out before it is sent. */
  shapes: Shapes
  /** Called when the dollar sets off for a pool, and again when Stellar confirms that it got through. */
  onGoing?: (leg: Leg, lap: number) => void
  onPassed?: (passed: Passed) => void
  /** Called once a trip was refused, before we know why. */
  onRefused?: (leg: Leg) => void
  /** Asked before each lap. False keeps the dollar at home for good. */
  another: (lapsHome: number) => boolean | Promise<boolean>
}

/**
 * Sends the dollar round and round: out through Pool A, home through Pool C. It does not ask first whether a trip will work. It
 * goes, and if somebody refuses it on the way, the refusal is on Stellar. A restarted server goes on from wherever it is.
 */
export async function fly(o: FlightOptions): Promise<Stopped | { laps: number }> {
  let { leg, carrying, nonce } = await whereIs(o)
  for (let laps = 0; ; ) {
    if (leg === 'A' && !(await o.another(laps))) return { laps }
    o.onGoing?.(leg, laps + 1)
    const end = await through(o, leg, carrying, nonce)
    if ('refused' in end) {
      o.onRefused?.(leg)
      return {
        leg,
        trip: end.trip,
        code: end.refused.code ?? null,
        finding: await whatBroke(o.chain, end.refused, sceneOf(o.copy, leg, carrying)),
        laps,
        carrying: { coin: leg === 'A' ? 'dollar' : 'euro', amount: `${carrying}` },
      }
    }
    o.onPassed?.({ leg, lap: laps + 1, hash: end.hash, ledger: end.ledger, paid: `${carrying}`, received: `${end.credit}` })
    nonce++
    if (leg === 'C') laps++
    ;[leg, carrying] = leg === 'A' ? ['C', end.credit] : ['A', o.amount]
  }
}

/**
 * Where the dollar is, by the guard's own receipts on Stellar. Never by balances: whoever runs these coins can send us some, and
 * that must not look like a dollar on its way.
 */
async function whereIs({ chain, copy, amount }: FlightOptions): Promise<{ leg: Leg; carrying: bigint; nonce: bigint }> {
  const nonce = (await chain.read(copy.guard, 'next_nonce', address(copy.carrier))) as bigint
  const last = nonce ? await receiptOf(chain, copy, nonce - 1n) : null
  return last?.route === copy.routes.out ? { leg: 'C', carrying: last.credit, nonce } : { leg: 'A', carrying: amount, nonce }
}
const receiptOf = (chain: Chain, copy: Copy, nonce: bigint) =>
  chain.read(copy.guard, 'receipt', address(copy.carrier), u64(nonce)) as Promise<{
    route: string
    credit: bigint
    ledger: number
  } | null>

type Through = { hash: string; ledger: number; credit: bigint } | { refused: Refused; trip: Stopped['trip'] }

/** One leg. Only a contract's "no" ends it. Anything else is our own connection or timing, so the dollar tries again. */
async function through(o: FlightOptions, leg: Leg, amount: bigint, nonce: bigint): Promise<Through> {
  const { chain, copy, shapes } = o
  const scene = sceneOf(copy, leg, amount)
  let sent = ''
  for (let tries = 1; ; tries++) {
    try {
      const [quote, next, ledger] = await Promise.all([
        // A pool that will not even name a price is no reason to stay at home.
        (chain.read(scene.pool.id, 'quote', address(scene.pays.id), i128(amount)) as Promise<bigint>).catch(notAsked),
        chain.read(copy.guard, 'next_nonce', address(copy.carrier)) as Promise<bigint>,
        chain.ledger(),
      ])
      if (next > nonce && sent) {
        // An earlier try got through, and only its answer was lost.
        const receipt = (await receiptOf(chain, copy, nonce))!
        return { hash: sent, ledger: receipt.ledger, credit: receipt.credit }
      }
      const operation = throughGuard({ scene, minOut: accept(quote), nonce, expires: ledger + ORDER_LEDGERS })
      const draft = await drafted(o, leg, operation, nonce)
      if (draft instanceof Refused) return { refused: draft, trip: null }
      const signed = chain.sign(draft, o.carrier)
      sent = signed.hash
      const outcome = await chain.submit(signed)
      if (outcome.status === 'expired') throw new Error(`${signed.hash} was never picked up`)
      if (outcome.status === 'success') {
        shapes[leg] = { bytes: draft.toXDR(), nonce: `${nonce}` }
        return { hash: outcome.hash, ledger: outcome.ledger, credit: (outcome.value as { credit: bigint }).credit }
      }
      const why = await chain.whyUndone(signed.hash)
      if (saysNo(why, copy)) return { refused: why, trip: { hash: outcome.hash, ledger: outcome.ledger } }
      delete shapes[leg] // what we said it would touch no longer fits, so the next one is tried out first
      throw why
    } catch (error) {
      if (tries === TRIES) throw error
      await new Promise(done => setTimeout(done, 400 * tries))
    }
  }
}

async function drafted({ chain, copy, shapes }: FlightOptions, leg: Leg, operation: Parameters<Chain['simulate']>[1], nonce: bigint) {
  const shape = shapes[leg]
  if (!shape)
    return chain.simulate(copy.carrier, operation).catch((error: unknown) => {
      if (saysNo(error, copy)) return error
      throw error
    })
  const key = (n: bigint) => receiptKey(copy.guard, copy.carrier, n)
  const before = new Transaction(shape.bytes, TESTNET.passphrase)
  return chain.launch(copy.carrier, before, operation, [[key(BigInt(shape.nonce)), key(nonce)]])
}

/** Did a contract refuse, and does that say something about the route? */
const saysNo = (error: unknown, { guard }: Copy): error is Refused =>
  error instanceof Refused && error.code !== undefined && !((error.by ?? guard) === guard && OUR_DOING.includes(error.code))

const notAsked = (error: unknown) => {
  if (error instanceof Refused) return 0n
  throw error
}
