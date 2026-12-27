import type { Mirror } from './index.ts'

/** One way from dollars to euros on the real network, for one amount. */
export type Way = {
  route: string
  name: string
  /** It answered, and nothing would go through. That is not the same as not knowing. */
  refused: boolean
  /** What arrives, in whole base units of EURC. Null when nothing would, or when we could not find out. */
  arrives: string | null
  /** The part that is missing, in hundredths of a percent, against a fair price. Never below nothing. */
  lossBps: number | null
  /** In how many of the last 24 hours this was too much for it. */
  hours: number
  /** Less gets through here, and this much has not all day. */
  small: boolean
}

const NAMES: Record<string, string> = {
  'Stellar DEX': "Stellar's own exchange",
  'Soroswap USDC/EURC pool': 'The Soroswap pool',
  'Aquarius USDC/EURC pool': 'The Aquarius pool',
}

/** From here on we call it a loss, in hundredths of a percent. Less is what changing money costs. */
export const A_LOSS = 50

/** Everything that the newest look says about turning this many dollars into euros. The best way comes first, and what we cannot tell last. */
export function waysToEuros({ latest, routes }: Pick<Mirror, 'latest' | 'routes'>, amount: string): Way[] {
  const ways = (latest?.laps ?? []).flatMap(lap => {
    const [first] = lap.stops
    if (lap.amount !== amount || first?.from !== 'USDC' || first.to !== 'EURC') return []
    const told = first.state !== 'stale' && first.state !== 'unknown'
    const known = told && first.received !== null && first.lossBps !== null
    const watch = routes.find(r => r.route === lap.route && r.amount === amount)
    return {
      route: lap.route,
      name: NAMES[first.venue] ?? first.venue,
      refused: told && first.received === null,
      arrives: known ? first.received : null,
      lossBps: known ? Math.max(0, first.lossBps!) : null,
      hours: watch?.hoursTooMuch ?? 0,
      small: watch?.limit === true,
    }
  })
  return ways.sort((a, b) => (a.lossBps ?? Infinity) - (b.lossBps ?? Infinity))
}

/** Dollars that are gone, from what was sent and the part that is missing: "$112", or "$1.26" for less than ten. */
export function gone(amount: string, lossBps: number): string {
  const numerator = BigInt(amount) * BigInt(lossBps)
  const unit = 10_000_000n * 10_000n
  if (numerator >= 10n * unit) return `$${((numerator + unit / 2n) / unit).toLocaleString('en-US')}`
  const cents = (numerator * 100n + unit / 2n) / unit
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}
