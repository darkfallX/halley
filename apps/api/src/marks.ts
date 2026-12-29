import type { MarkRow, Store } from '@orbit/db'
import type { SwapWatch } from '@orbit/mirror'
import {
  type CheckedSwap,
  type MarkedSwap,
  type Marks,
  NOTE_GOOD_FOR_MS,
  type Observation,
  type PriceNow,
  lostMoney,
  noteOf,
  saidBy,
  stellarNoteOf,
} from '@orbit/sdk'
import type { Chain } from '@orbit/stellar'
import { type Keypair, Operation } from '@stellar/stellar-sdk'

/** Set on 29 December 2026, before the first swap was marked. Both are always shown. */
export const MARK_LIMITS = [50, 100]
const TELLING = 100
const LATEST = 12

type Options = {
  store: Store
  chain: Pick<Chain, 'sendClassic' | 'closedAt'>
  key: Keypair
  swaps: Pick<SwapWatch, 'settled' | 'lately'>
}

/**
 * Halley's prices get marked by the real network. Each one is written on Stellar's test network first, as plain text. Real swaps
 * that other people make afterwards are then held against it: would we have refused, and did it lose? Nothing is left out.
 */
export class Marker {
  readonly #o: Options
  #writing = false
  #marking: Promise<void> = Promise.resolve()
  #work: Promise<void> = Promise.resolve()
  constructor(o: Options) {
    this.#o = o
  }
  get account() {
    return this.#o.key.publicKey()
  }
  /** While one price is still on its way the next look is left out, so that an old price can never pass for a new one. */
  seen(look: Observation) {
    this.#marking = this.#marking.then(() => this.mark()).catch(error => console.error('marks:', (error as Error).message))
    if (this.#writing) return
    this.#writing = true
    this.#work = this.write(look)
      .catch(error => console.error('writing a price:', (error as Error).message))
      .finally(() => {
        this.#writing = false
      })
  }
  async stop() {
    await Promise.all([this.#work, this.#marking])
  }

  async write({ at, prices }: Pick<Observation, 'at' | 'prices'>) {
    const { store, chain, key, swaps } = this.#o
    const [note, stellar] = [noteOf(prices), stellarNoteOf(swaps.lately())]
    // Nothing that nobody agrees on is worth a transaction.
    if ((note.match(/\?/g) ?? []).length > 1) return
    await store.marks.note(at, note, stellar)
    const { hash, ledger } = await chain.sendClassic(
      [key],
      [Operation.manageData({ name: 'price', value: note }), Operation.manageData({ name: 'stellar', value: stellar })],
    )
    await store.marks.written(at, hash, ledger, await chain.closedAt(hash))
  }

  /** Marks every swap that is new and settled. It uses only a price that Stellar had closed before the swap. */
  async mark() {
    const { store, swaps } = this.#o
    const { first } = await store.marks.notes()
    if (!first) return
    const settled = swaps.settled(first.getTime())
    const known = await store.marks.known(settled.map(s => s.tx))
    for (const swap of settled) {
      if (known.has(swap.tx)) continue
      const price = await store.marks.before(swap.at)
      const inTime = price?.closed_at && Date.parse(swap.at) - price.closed_at.getTime() <= NOTE_GOOD_FOR_MS ? price : null
      const said = inTime && saidBy(inTime.note, swap, inTime.stellar)
      await store.marks.mark({
        tx: swap.tx,
        at: swap.at,
        said_bps: said,
        loss_bps: swap.lossBps,
        lost: swap.lost,
        was_lost: lostMoney(swap),
        price_tx: inTime?.tx ?? null,
        with_stellar: !!inTime?.stellar,
        swap,
      })
    }
  }

  /** The newest price on Stellar, as long as it is good. */
  async price(now = Date.now()): Promise<PriceNow | null> {
    const { newest } = await this.#o.store.marks.notes()
    const until = newest?.closed_at ? newest.closed_at.getTime() + NOTE_GOOD_FOR_MS : 0
    if (!newest || until < now) return null
    return {
      note: newest.note,
      stellar: newest.stellar,
      tx: newest.tx!,
      at: newest.closed_at!.toISOString(),
      validUntil: new Date(until).toISOString(),
    }
  }

  async report(): Promise<Marks> {
    const { marks } = this.#o.store
    const scored = (withStellar: boolean) =>
      Promise.all(MARK_LIMITS.map(async limitBps => ({ limitBps, ...(await marks.count(limitBps, withStellar)) })))
    const [{ n, first, newest }, scores, before, noPrice, telling, latest] = await Promise.all([
      marks.notes(),
      scored(true),
      scored(false),
      marks.unknown(),
      marks.telling<CheckedSwap>(MARK_LIMITS.at(-1)!, TELLING),
      marks.latest<CheckedSwap>(LATEST),
    ])
    return {
      account: this.account,
      since: first?.toISOString() ?? null,
      notes: n,
      newest: newest && { note: newest.note, tx: newest.tx!, at: newest.closed_at!.toISOString() },
      scores,
      before: before[0]!.judged ? before : null,
      noPrice,
      telling: telling.map(shown),
      latest: latest.map(shown),
    }
  }
}
const shown = ({ swap, said_bps, price_tx }: MarkRow<CheckedSwap>): MarkedSwap => ({ swap, saidBps: said_bps, price: price_tx })
