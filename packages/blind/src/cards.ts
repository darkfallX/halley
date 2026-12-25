import type { Fault } from '@orbit/routes'
import { address, call, i128, u32, u64 } from '@orbit/stellar'
import { xdr } from '@stellar/stellar-sdk'
import type { Copy } from './copy.ts'

export type Place = 'Pool A' | 'Pool C' | 'Price 1' | 'Price 2' | 'dollar' | 'euro'
/** One way to break a copy. `place` and `fault` are what Halley has to say. Both are null for changing nothing. */
export type Card = { id: string; place: Place | null; fault: Fault | null; act: (copy: Copy) => xdr.Operation }

const UNIT = 10_000_000n
/** Two days, where the rule allows one. */
const LONG_AGO = 172_800n
const no = xdr.ScVal.scvBool(false)

/**
 * How much less a cheating pool pays, in hundredths of a percent. The visitor changes this one number in the prepared transaction
 * before signing it, so we have never seen the transaction that lands, and Halley has to find the number too.
 */
export const CHEAT = { usual: 1_000, least: 100, most: 5_000 }
/** A payment that asks for at most 0.5% less than promised still gets through below this. So Halley says that nothing is wrong. */
export const TOO_SMALL = 50

const pool = (letter: 'A' | 'C'): Card[] => {
  const place = `Pool ${letter}` as const
  const name = `pool-${letter.toLowerCase()}`
  return [
    { id: `${name}-pays-less`, place, fault: 'pays less', act: c => call(c.pools[letter], 'set_short_delivery', u32(CHEAT.usual)) },
    { id: `${name}-empty`, place, fault: 'empty', act: c => call(c.pools[letter], 'drain', u32(9_999)) },
    { id: `${name}-frozen`, place, fault: 'frozen', act: c => call(c.coins.usd, 'set_authorized', address(c.pools[letter]), no) },
  ]
}
const price = (n: 1 | 2): Card[] => {
  const place = `Price ${n}` as const
  return [
    { id: `price-${n}-silent`, place, fault: 'silent', act: c => call(c.prices[n - 1]!, 'set', i128(UNIT), u64(LONG_AGO)) },
    { id: `price-${n}-lies`, place, fault: 'lies', act: c => call(c.prices[n - 1]!, 'set', i128((UNIT * 105n) / 100n), u64(0n)) },
  ]
}
const coin = (place: 'dollar' | 'euro', key: 'usd' | 'eur'): Card => ({
  id: `${place}-frozen`,
  place,
  fault: 'frozen',
  act: c => call(c.coins[key], 'set_authorized', address(c.carrier), no),
})

export const NOTHING = 'nothing'
/** All of them look the same from outside until somebody opens them: one transaction, from one account, with one number. */
export const CARDS: Card[] = [
  ...pool('A'),
  ...pool('C'),
  ...price(1),
  ...price(2),
  coin('dollar', 'usd'),
  coin('euro', 'eur'),
  // The cheating switch of Pool A, set to zero. Anyone who only read the name of the call would accuse an honest pool.
  { id: NOTHING, place: null, fault: null, act: c => call(c.pools.A, 'set_short_delivery', u32(0)) },
]
