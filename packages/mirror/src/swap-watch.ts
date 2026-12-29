import { type CheckedSwap, type RealSwap, type RealSwaps, type SwapPlace, lostMoney } from '@orbit/sdk'
import type { Provider, ReadOnlyNetwork } from './network.ts'
import { FIVE_MINUTES, type Found, type Rates, check, minimumOf, readRates, readSwaps } from './swaps.ts'

const WEEK = 7 * 86_400_000
const HOUR = 3_600_000
/** Stellar closes a ledger about every five seconds, and the providers keep a little more than a week. */
const LEDGERS_A_WEEK = WEEK / 5_000
/** Ledgers fall away while we read, so we do not start with the very oldest. */
const MARGIN = 500
/** Nothing new for this long means that we have lost sight of it. */
const TOO_QUIET = 10 * 60_000
const MOST_SHOWN = 12
/** A swap is held against prices of up to a quarter of an hour later. After this long they are all there, and its result stays. */
const SETTLED = 20 * 60_000
/** While there is no whole week to show yet, a failed look is tried again this soon. */
const SOON = 10_000

const nap = (ms: number) => new Promise(done => setTimeout(done, ms))

/**
 * Reads the real swaps of the last seven days, and then every new one. It keeps them in memory: Stellar's own record is the
 * original, and after a start the week is read again. It is given no keys, so it can only look.
 */
export class SwapWatch {
  readonly #network: ReadOnlyNetwork
  readonly #every: number
  /** Between two questions, so that a free server is never flooded. */
  readonly #pause: number
  #cursor: string | null = null
  /** The time of the last ledger up to which everything was read. */
  #until = 0
  /** The last time that every swap also had its price. Before that, no loss found may only mean not looked at yet. */
  #whole = 0
  #swaps: RealSwap[] = []
  /** Every swap we saw, by the hour, and why we could not check it. */
  readonly #hours = new Map<number, { read: number; otherCoins: number; partOfMore: number }>()
  #last: { tx: string; swap: RealSwap | null; alone: boolean } | null = null
  readonly #rates: Rates = { EURC: new Map(), XLM: new Map() }
  readonly #ratesUntil = { EURC: 0, XLM: 0 }
  readonly #minimum = new Map<string, string | null>()
  #stopped = false
  #timer: NodeJS.Timeout | undefined
  #looking: Promise<void> = Promise.resolve()

  constructor(network: ReadOnlyNetwork, everySeconds = 60, pause = 400) {
    this.#network = network
    this.#every = everySeconds * 1_000
    this.#pause = pause
  }

  start() {
    this.#looking = this.look()
      .catch(error => console.error('real swaps:', (error as Error).message))
      .then(() => {
        if (!this.#stopped) this.#timer = setTimeout(() => this.start(), this.#whole ? this.#every : Math.min(this.#every, SOON))
      })
  }

  async stop() {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#looking
  }

  /** Reads on from where it was. If something fails in the middle, the next look goes on from there. */
  async look(now = Date.now()) {
    const { provider } = await this.#network.provider(now)
    await this.#readSwaps(provider, now)
    for (const coin of ['XLM', 'EURC'] as const) await this.#readRates(coin, now)
    this.#forget(now)
    if (this.#stopped) return
    this.#whole = now
    for (const { tx } of this.#checked().filter(lostMoney)) {
      if (this.#minimum.has(tx) || this.#stopped) continue
      await nap(this.#pause)
      this.#minimum.set(tx, await minimumOf(this.#network, this.#swaps.find(s => s.tx === tx)!))
    }
  }

  async #readSwaps(provider: Provider, now: number) {
    for (let done = false; !done && !this.#stopped; ) {
      const from = this.#cursor
        ? { cursor: this.#cursor }
        : { ledger: Math.max(provider.oldest + MARGIN, provider.ledger - LEDGERS_A_WEEK) }
      const page = await readSwaps(this.#network, provider.url, from).catch(async error => {
        // After a long silence the place we stopped at may be gone. Then the week starts again, from nothing.
        if (this.#until && now - this.#until > WEEK) this.#startAgain()
        throw error
      })
      for (const one of page.found) this.#keep(one)
      this.#cursor = page.cursor
      done = page.done
      if (done) this.#until = now
      else await nap(this.#pause)
    }
  }

  #startAgain() {
    this.#cursor = this.#last = null
    this.#until = this.#whole = 0
    this.#swaps = []
    this.#hours.clear()
  }

  /** Several swaps in one transaction are steps of a longer trade. One step alone says nothing about what the payer got. */
  #keep({ tx, at, swap }: Found) {
    const hour = Math.floor(Date.parse(at) / HOUR)
    const count = this.#hours.get(hour) ?? { read: 0, otherCoins: 0, partOfMore: 0 }
    this.#hours.set(hour, count)
    count.read++
    if (this.#last?.tx === tx) {
      count.partOfMore++
      if (!this.#last.alone) return
      this.#last.alone = false
      count.partOfMore++
      if (this.#last.swap) this.#swaps.pop()
      else count.otherCoins--
      return
    }
    this.#last = { tx, swap, alone: true }
    if (swap) this.#swaps.push(swap)
    else count.otherCoins++
  }

  async #readRates(coin: 'EURC' | 'XLM', now: number) {
    // The last five minutes were not over yet, so they are read again.
    let from: number | null = Math.max(this.#ratesUntil[coin] - 3 * FIVE_MINUTES, now - WEEK - HOUR)
    while (from !== null && !this.#stopped) {
      const next: number | null = await readRates(this.#network, coin, from, now, this.#rates)
      this.#ratesUntil[coin] = next ?? now
      from = next
      if (next) await nap(this.#pause)
    }
  }

  #forget(now: number) {
    const oldest = now - WEEK
    this.#swaps = this.#swaps.filter(s => Date.parse(s.at) >= oldest)
    for (const hour of this.#hours.keys()) if ((hour + 1) * HOUR < oldest) this.#hours.delete(hour)
    for (const rates of Object.values(this.#rates))
      for (const time of rates.keys()) if (time * FIVE_MINUTES < oldest - HOUR) rates.delete(time)
    const kept = new Set(this.#swaps.map(s => s.tx))
    for (const tx of this.#minimum.keys()) if (!kept.has(tx)) this.#minimum.delete(tx)
  }

  #checked(): CheckedSwap[] {
    return this.#swaps.flatMap(swap => {
      const answer = check(swap, this.#rates)
      return answer ? { ...answer, minimum: this.#minimum.get(swap.tx) ?? null } : []
    })
  }

  /** Every swap since then whose result can no longer change. Nothing while a price may still be missing. */
  settled(since: number): CheckedSwap[] {
    return this.#checked().filter(s => Date.parse(s.at) >= since && Date.parse(s.at) < this.#whole - SETTLED)
  }

  /**
   * What each coin fetched on Stellar's own exchange in the newest five minutes that are over. Null when nobody traded it for an
   * hour, or when we could not look.
   */
  lately(now = Date.now()): Record<'EURC' | 'XLM', bigint | null> {
    const of = (coin: 'EURC' | 'XLM') => {
      if (now - this.#ratesUntil[coin] > TOO_QUIET) return null
      const over = Math.floor(now / FIVE_MINUTES) - 1
      for (let ago = 0; ago < HOUR / FIVE_MINUTES; ago++) {
        const rate = this.#rates[coin].get(over - ago)
        if (rate) return rate
      }
      return null
    }
    return { EURC: of('EURC'), XLM: of('XLM') }
  }

  report(now = Date.now()): RealSwaps {
    const checked = this.#checked()
    const lost = checked.filter(lostMoney).sort((a, b) => (BigInt(a.lost) > BigInt(b.lost) ? -1 : 1))
    const counts = [...this.#hours.values()]
    const sum = (of: 'read' | 'otherCoins' | 'partOfMore') => counts.reduce((all, c) => all + c[of], 0)
    const at = (place: SwapPlace) => (s: CheckedSwap) => s.place === place
    const since = this.#hours.size ? Math.max(Math.min(...this.#hours.keys()) * HOUR, now - WEEK) : null
    return {
      current: this.#whole > 0 && now - this.#whole < TOO_QUIET,
      since: since === null ? null : new Date(since).toISOString(),
      until: this.#whole ? new Date(this.#whole).toISOString() : null,
      read: sum('read'),
      places: (Object.keys(this.#network.watch.swaps) as SwapPlace[]).map(place => ({
        place,
        checked: checked.filter(at(place)).length,
        lost: lost.filter(at(place)).length,
      })),
      notChecked: { otherCoins: sum('otherCoins'), partOfMore: sum('partOfMore'), noPrice: this.#swaps.length - checked.length },
      lost: lost.length,
      lostInAll: `${lost.reduce((all, s) => all + BigInt(s.lost), 0n)}`,
      worst: lost.slice(0, MOST_SHOWN),
      latest: checked.slice(-MOST_SHOWN).reverse(),
    }
  }
}
