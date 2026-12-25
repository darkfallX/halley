import type { Keypair } from '@stellar/stellar-sdk'
import { type Chain, address, call, i128, u64 } from '@orbit/stellar'
import type { Manifest } from './manifest.ts'

const FAIR_PRICE = 10_000_000n
const FRESH_MS = 25_000
const DAY = 17_280

/**
 * The lab's price feeds go stale after 60 seconds, so something has to keep them fresh.
 * We run both of them. That makes them a test fixture, not two independent sources.
 */
export class FeedKeeper {
  readonly #work: () => Promise<unknown>
  #freshAt = 0
  #running: Promise<void> | null = null
  constructor(chain: Chain, m: Manifest, keepers: Keypair[]) {
    this.#work = () => Promise.all(m.feeds.map((feed, i) => chain.send(keepers[i]!, call(feed, 'set', i128(FAIR_PRICE), u64(0n)))))
  }
  /** Laps running at the same time share one refresh. `anyway` is for when our guard already called them too old. */
  async fresh(anyway = false) {
    if (!anyway && Date.now() - this.#freshAt < FRESH_MS) return
    // Counted from before we asked. On a slow connection the answer can come long after the price was set.
    const asked = Date.now()
    this.#running ??= this.#work()
      .then(() => void (this.#freshAt = asked))
      .finally(() => (this.#running = null))
    await this.#running
  }
}

/** Every lap pushes the shallow pool the same way. This trades it back once it is 0.5% out. */
export async function rebalance(chain: Chain, m: Manifest, admin: Keypair) {
  const [usd, eur] = (await chain.read(m.pools.A, 'reserves')) as [bigint, bigint]
  const gap = usd > eur ? usd - eur : eur - usd
  if (gap * 200n < usd + eur) return null
  const tokenIn = usd > eur ? m.assets.ODEUR : m.assets.ODUSD
  const who = address(admin.publicKey())
  return (await chain.send(admin, call(m.pools.A, 'swap', who, address(tokenIn), i128(gap / 2n), i128(0n), who))).hash
}

/** The contracts top themselves up below 15 days, charging whoever calls. Staying above 20 keeps that from happening. */
export const payRent = (chain: Chain, m: Manifest, payer: Keypair) =>
  chain.payRent(
    payer,
    [
      ...Object.values(m.pools),
      ...m.feeds,
      m.policy,
      m.guard,
      m.registry,
      m.treasury,
      ...Object.values(m.assets),
      ...(m.connected ? [m.connected.venue, m.connected.agentLimit, ...m.connected.feeds.out, ...m.connected.feeds.home] : []),
    ],
    Object.values(m.code),
    20 * DAY,
    30 * DAY,
  )
