import type { Store } from '@orbit/db'
import type { Observation } from '@orbit/sdk'
import { follow, observe, type ReadOnlyNetwork } from '@orbit/mirror'

/** Looks at the real network again and again, and saves what it saw. It is given no keys, so it can only look. */
export class Watcher {
  readonly #store: Store
  readonly #network: ReadOnlyNetwork
  readonly #every: number
  /** Hears about every look, and never holds the next one up. */
  readonly #seen: (look: Observation) => void
  #stopped = false
  #timer: NodeJS.Timeout | undefined
  #looking: Promise<void> = Promise.resolve()

  constructor(store: Store, network: ReadOnlyNetwork, everySeconds: number, seen: (look: Observation) => void = () => {}) {
    this.#store = store
    this.#network = network
    this.#every = everySeconds * 1_000
    this.#seen = seen
  }

  start() {
    const began = Date.now()
    this.#looking = this.look()
      .catch(error => console.error('watcher:', error))
      .then(() => {
        if (!this.#stopped) this.#timer = setTimeout(() => this.start(), Math.max(1_000, this.#every - (Date.now() - began)))
      })
  }

  async stop() {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#looking
  }

  async look() {
    const seen = await observe(this.#network)
    this.#seen(seen)
    try {
      const { provider } = await this.#network.provider()
      const batch = await follow(this.#network, provider, await this.#store.nextLedger('mainnet'))
      await this.#store.saveEvents('mainnet', batch.events, batch.nextLedger, batch.gap)
    } catch (error) {
      seen.problems.push(`contract events: ${(error as Error).message}`)
    }
    await this.#store.saveObservation('mainnet', seen.at, seen)
  }
}
