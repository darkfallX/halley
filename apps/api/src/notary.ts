import type { StampRow, Store } from '@orbit/db'
import { type LastingKey, signForGood } from '@orbit/evidence'
import type { Stamp } from '@orbit/sdk'
import { type Chain, bytes, call } from '@orbit/stellar'
import type { Keypair } from '@stellar/stellar-sdk'
import { PUBLIC_LAP } from './status.ts'

type Options = {
  store: Store
  chain: Chain
  /** The contract that checks the signature. Every copy of Halley uses the same one. */
  contract: string
  key: LastingKey
  /** Pays the network's fee. Whose account it is means nothing: only the signature counts. */
  payer: Keypair
  pause?: number
}
const PAUSE = 10_000
const AFTER_TROUBLE = 60_000

/**
 * Takes finished receipts to the notary on Stellar, one at a time, each signed with a key that a quantum computer could not copy
 * either. It has an account and a pace of its own: nothing else in Halley ever waits for it.
 */
export class Notary {
  readonly #o: Options
  #timer: NodeJS.Timeout | null = null
  #working: Promise<void> = Promise.resolve()
  #stopping = false
  constructor(o: Options) {
    this.#o = o
  }

  start() {
    this.#timer = setTimeout(() => (this.#working = this.#round()), this.#o.pause ?? PAUSE)
  }
  async stop() {
    this.#stopping = true
    if (this.#timer) clearTimeout(this.#timer)
    await this.#working
  }
  async #round() {
    const pause = await this.stampNext().then(
      more => (more ? 0 : (this.#o.pause ?? PAUSE)),
      (error: Error) => {
        console.error('notary:', error.message)
        return AFTER_TROUBLE
      },
    )
    if (!this.#stopping) this.#timer = setTimeout(() => (this.#working = this.#round()), pause)
  }

  /** False when no receipt was waiting. */
  async stampNext(): Promise<boolean> {
    const { store, chain, contract, key, payer } = this.#o
    const waiting = await store.stamps.next(PUBLIC_LAP)
    if (!waiting) return false
    if (await this.#sentBefore(waiting)) return true
    const { run_id, receipt } = waiting
    const found = (await chain.read(contract, 'stamped', bytes(key.id), bytes(receipt))) as { ledger: number } | null | undefined
    if (found) {
      await store.stamps.done(run_id, waiting.tx, found.ledger)
      return true
    }
    const signature = Buffer.from(signForGood(receipt, key)).toString('hex')
    const ask = call(contract, 'stamp', bytes(Buffer.from(key.publicKey).toString('hex')), bytes(receipt), bytes(signature))
    const signed = chain.sign(await chain.simulate(payer.publicKey(), ask), payer)
    await store.stamps.sending(run_id, signed.hash, signed.validUntil)
    const outcome = await chain.submit(signed)
    if (outcome.status !== 'success') throw new Error(`the stamp for ${run_id} ended as "${outcome.status}": ${outcome.hash}`)
    await store.stamps.done(run_id, outcome.hash, outcome.ledger)
    return true
  }
  /** A transaction may have been left behind. Did it land? If nobody can say, this throws, and nothing new is sent. */
  async #sentBefore({ run_id, tx, valid_until }: StampRow) {
    if (!tx || !valid_until) return false
    const outcome = await this.#o.chain.settle(tx, valid_until)
    if (outcome.status !== 'success') return false
    await this.#o.store.stamps.done(run_id, tx, outcome.ledger)
    return true
  }
}

/** What the website and other programs are told about a stamp. */
export const stampOf = (row: StampRow | null, notary: { contract: string; signer: string } | null): Stamp | null =>
  row?.ledger && notary ? { ...notary, receipt: row.receipt, tx: row.tx, ledger: row.ledger } : null
