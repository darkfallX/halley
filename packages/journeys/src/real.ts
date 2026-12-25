import { type KnownCoin, lookAtCoins } from '@orbit/mirror'
import type { Kit } from './journey.ts'
import { patiently } from './patience.ts'

/** What the real network says about real coins of one kind, read-only. A coin we could not look up has no holders. */
export const realCoins = ({ real, coins }: Kit, kind: KnownCoin['kind']) =>
  patiently(
    async () =>
      lookAtCoins(
        real.look((await real.provider()).provider),
        coins.filter(c => c.kind === kind),
      ),
    { good: seen => seen.every(c => c.holders !== null) },
  )
