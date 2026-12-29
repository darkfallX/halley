import { ROUTES, findAquarius } from '@orbit/journeys'
import type { Manifest } from '@orbit/routes'
import { type Chain, address, bytes, call, i128, list, struct, symbol, u32, u64 } from '@orbit/stellar'
import type { Keypair } from '@stellar/stellar-sdk'

type Rule = {
  token_in: string
  token_out: string
  venues: { address: string; code: Uint8Array }[]
  feeds: string[]
  max_amount_in: bigint
  window_budget: bigint
  window_ledgers: number
  max_loss_bps: number
  max_feed_age_secs: bigint
  max_feed_gap_bps: number
}

/**
 * Lets the guard trade there too. A published rule never changes: this publishes the next one, with the same terms and one
 * more place in it. Says which routes were changed. Nothing happens on a second run.
 */
export async function allowAquarius(chain: Chain, admin: Keypair, m: Manifest): Promise<string[]> {
  const found = m.connected && (await findAquarius(chain))
  if (!found) return []
  const changed: string[] = []
  for (const route of Object.values(ROUTES)) {
    const [, rule] = (await chain.read(m.policy, 'active_policy', symbol(route))) as [number, Rule]
    if (rule.venues.some(v => v.address === found.contract)) continue
    const venues = [
      ...rule.venues.map(v => ({ address: v.address, code: Buffer.from(v.code).toString('hex') })),
      { address: found.contract, code: found.code },
    ]
    const next = struct({
      token_in: address(rule.token_in),
      token_out: address(rule.token_out),
      venues: list(venues.map(v => struct({ address: address(v.address), code: bytes(v.code) }))),
      feeds: list(rule.feeds.map(address)),
      max_amount_in: i128(rule.max_amount_in),
      window_budget: i128(rule.window_budget),
      window_ledgers: u32(rule.window_ledgers),
      max_loss_bps: u32(rule.max_loss_bps),
      max_feed_age_secs: u64(rule.max_feed_age_secs),
      max_feed_gap_bps: u32(rule.max_feed_gap_bps),
    })
    await chain.send(admin, call(m.policy, 'publish_policy', symbol(route), next))
    changed.push(route)
  }
  return changed
}
