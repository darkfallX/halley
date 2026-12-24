import { parseUnits } from '@orbit/domain'
import type { Holdings } from './gate.ts'

type Line = {
  asset_type: string
  asset_code?: string
  asset_issuer?: string
  balance: string
  selling_liabilities?: string
  is_authorized?: boolean
}
export type HorizonAccount = {
  account_id: string
  sequence: string
  subentry_count: number
  num_sponsoring: number
  num_sponsored: number
  signers: { key: string; weight: number }[]
  balances: Line[]
}

const HALF_XLM = 5_000_000n
/** Reads an account the way Stellar's own Horizon describes it. The minimum balance is money that cannot be spent. */
export function holdingsOf(a: HorizonAccount, usdcIssuer: string, at: number, theirClock: number): Holdings {
  const free = (l?: Line) => (l ? parseUnits(l.balance, 7) - parseUnits(l.selling_liabilities ?? '0', 7) : 0n)
  const usdc = a.balances.find(b => b.asset_code === 'USDC' && b.asset_issuer === usdcIssuer)
  const xlm =
    free(a.balances.find(b => b.asset_type === 'native')) - HALF_XLM * BigInt(2 + a.subentry_count + a.num_sponsoring - a.num_sponsored)
  return {
    at,
    theirClock,
    account: a.account_id,
    usdc: String(free(usdc)),
    spendableXlm: String(xlm > 0n ? xlm : 0n),
    sequence: a.sequence,
    frozen: usdc?.is_authorized !== true,
    othersCanSign: a.signers.some(s => s.key !== a.account_id && s.weight > 0),
  }
}
