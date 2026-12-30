import type { EmptiedPool, KindReplay } from '@orbit/sdk'
import { commas } from './format.ts'

type Coin = Pick<EmptiedPool, 'coin' | 'decimals'>
/** An amount of any coin, short enough to read: "25,388 USDC" or "0.3052 BTC". The two never end up on different lines. */
export function amountOf({ coin, decimals }: Coin, atoms: bigint | string) {
  const n = Number(BigInt(atoms)) / 10 ** decimals
  return `${commas(Number(n.toFixed(n < 1 ? 4 : n < 1_000 ? 2 : 0)))}\u00a0${coin}`
}
/** What had left the pools by then, each coin added up on its own. */
export function goneBy({ emptied }: KindReplay, at: number): string {
  const gone = emptied.filter(e => e.at <= at)
  if (!gone.length) return 'No pool has been emptied yet.'
  const sums = new Map<string, Coin & { sum: bigint }>()
  for (const e of gone) sums.set(e.coin, { ...e, sum: (sums.get(e.coin)?.sum ?? 0n) + BigInt(e.left) })
  return `${gone.length} of ${emptied.length} pools emptied so far. Gone: ${[...sums.values()].map(c => amountOf(c, c.sum)).join(', ')}.`
}
/** What the hour can and cannot say about false alarms. */
export function alarmsOf({ pools, falseAlarms, emptyAllAlong, quietByStart }: KindReplay['others']): string {
  const ran = `${falseAlarms || 'None'} of those ${pools} pools ran out of a coin in this hour.`
  if (!emptyAllAlong) return ran
  const before = `But ${emptyAllAlong} had none or almost none of some coin before our record begins, and we did not count them.`
  return `${ran} ${before}${quietByStart ? ` A watch that had been running longer could have raised a false alarm for ${quietByStart} of them.` : ''}`
}
/** "yUSDC/USDC" is "yUSDC and USDC" to a reader. */
export const pairOf = (name: string) => name.split('/').join(' and ')
/** What about a dollar would have brought back, in cents. */
export const centsOf = (bps: number) => (bps === 0 ? 'nothing' : `${bps / 100} cents`)
