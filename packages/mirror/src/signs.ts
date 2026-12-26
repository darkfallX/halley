import type { Observation, Verdict } from '@orbit/sdk'
import { PRICE_DECIMALS } from './prices.ts'

const DOLLAR = 10n ** BigInt(PRICE_DECIMALS)
const ONE_PERCENT = DOLLAR / 100n

/** Is USDC still worth a dollar? A trip from USDC to USDC cannot show it, because it only counts coins. */
export function pegOf({ prices }: Pick<Observation, 'prices'>): Verdict {
  const usd = prices.USDC?.usd
  if (!usd) return { state: 'unknown', stoppedAt: null, reason: 'no_price', why: 'no agreed price for USDC' }
  const off = BigInt(usd) - DOLLAR
  if (off <= ONE_PERCENT && off >= -ONE_PERCENT) return { state: 'healthy', stoppedAt: null, reason: null, why: null }
  return { state: 'unsafe_under_policy', stoppedAt: null, reason: null, why: `one USDC was worth $${(Number(usd) / 1e14).toFixed(4)}` }
}

/** Is Stellar itself still going on? */
export function ledgersOf({ stopped, ledgers, problems }: Observation): Verdict {
  if (stopped) return { state: 'unavailable', stoppedAt: null, reason: null, why: problems[0] ?? null }
  return { state: ledgers ? 'healthy' : 'unknown', stoppedAt: null, reason: null, why: null }
}
