import { type KnownCoin, lookAtCoins } from '@orbit/mirror'
import type { Kit } from './journey.ts'
import { patiently } from './patience.ts'

/** What the real network says about real coins of one kind, read-only. If we cannot find out, that is on us, not on the coin. */
export async function realCoins(
  { real, coins }: Pick<Kit, 'real' | 'coins'>,
  kind: KnownCoin['kind'],
  time: { longest?: number; pause?: number } = {},
) {
  const wanted = coins.filter(c => c.kind === kind)
  const seen = await patiently(async () => lookAtCoins(real.look((await real.provider()).provider), wanted), {
    good: seen => seen.every(c => c.holders !== null),
    ...time,
  })
  const lost = seen.filter(c => c.holders === null)
  if (lost.length) throw new Error(`we could not look up ${lost.map(c => `${c.code} (${c.why})`).join(', ')}`)
  return seen
}
