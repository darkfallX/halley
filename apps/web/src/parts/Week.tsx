import type { RealSwaps } from '@orbit/sdk'
import { type Loaded, halley, useLoad } from '../lib/api.ts'
import { commas } from '../lib/format.ts'
import { Trouble, Waiting } from './States.tsx'

/** Dollars and cents, from whole base units. */
export const cents = (atoms: string) => `$${(Number(BigInt(atoms)) / 1e7).toFixed(2)}`
/** Two decimals, rounded as people do. */
export const about = (atoms: string) => {
  const hundredths = (BigInt(atoms) + 50_000n) / 100_000n
  return `${commas(hundredths / 100n)}.${String(hundredths % 100n).padStart(2, '0')}`
}
export const checkedIn = ({ places }: RealSwaps) => places.reduce((all, p) => all + p.checked, 0)
export const useSwaps = () => useLoad(halley.swaps, 30_000)

/** What to say while there is no report to go by. An old or half-read week must not pass for this one. */
export function NoSwaps({ of: { data, error, again } }: { of: Loaded<RealSwaps> }) {
  if (!data && error) return <Trouble again={again}>{error}</Trouble>
  if (!data) return <Waiting>Reading this week's swaps</Waiting>
  return (
    <Trouble again={again}>
      We are still reading this week's swaps. That takes a few minutes after a start, so please look again soon.
    </Trouble>
  )
}
