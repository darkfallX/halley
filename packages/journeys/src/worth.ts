import { fairPrice } from '@orbit/mirror'
import type { Kit } from './journey.ts'
import type { Coin } from './money.ts'
import { patiently } from './patience.ts'

/** The guard's own limit too: a trade may cost at most 3% of what the money is worth. */
const KEEPS = 97n
export const leastOf = (worth: bigint) => (worth * KEEPS) / 100n

/**
 * What this much is worth at real prices, from outside the exchange that makes the offer. Null when we could not find out:
 * that says nothing about the offer.
 */
export async function worthOf({ real }: Pick<Kit, 'real'>, from: Coin, to: Coin, atoms: bigint, longest = 15_000): Promise<bigint | null> {
  const ask = async () => {
    const look = real.look((await real.provider()).provider)
    const now = Math.floor(Date.now() / 1000)
    const [a, b] = await Promise.all([from, to].map(c => fairPrice(look, c.code as Parameters<typeof fairPrice>[1], now)))
    return a!.usd && b!.usd ? (atoms * a!.usd) / b!.usd : null
  }
  return patiently(ask, { good: worth => worth !== null, longest }).catch(() => null)
}
