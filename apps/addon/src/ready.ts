import type { PriceNow } from '@orbit/sdk'

/** A price must still be good for this long, so that it does not run out while it is used. */
const SPARE_MS = 15_000

/** Keeps the last price at hand, so that nobody waits for one when they press Swap. */
export function priceKeeper(fetchOne: () => Promise<PriceNow | null>, now = Date.now) {
  let last: PriceNow | null = null
  let asking: Promise<PriceNow | null> | null = null
  const ready = () => (last && Date.parse(last.validUntil) - now() > SPARE_MS ? last : null)
  const ask = () =>
    (asking ??= fetchOne()
      .catch(() => null)
      .then(got => {
        asking = null
        if (got) last = got
        return got
      }))
  return {
    ready,
    /** The one at hand, or a new one. Null when there is none to be had. */
    get: async () => ready() ?? (await ask()),
    refresh: () => void ask(),
  }
}
