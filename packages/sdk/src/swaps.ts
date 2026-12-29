import { A_LOSS } from './losses.ts'

/** The exchanges whose real swaps we check. */
export type SwapPlace = 'Soroswap' | 'Aquarius'
type Coin = 'USDC' | 'EURC' | 'XLM'

/** One swap that somebody really made on the real network. It is not ours. Amounts are whole base units, 7 decimals. */
export type RealSwap = { tx: string; at: string; place: SwapPlace; from: Coin; to: Coin; paid: string; got: string }

/** The same swap next to what Stellar's own exchange was paying in those minutes. */
export type CheckedSwap = RealSwap & {
  /** What the same money was worth there, in the coin that was bought. */
  fair: string
  /** The part that is missing, in hundredths of a percent. Below nothing when the swap did better. */
  lossBps: number
  /** The same in dollars, 7 decimals. */
  lost: string
  /** The least the payer had said they would take. Null when we did not look, or could not read it. */
  minimum: string | null
}

/** The last seven days of real swaps, read from Stellar's own records. */
export type RealSwaps = {
  /** False while we are still reading the week or its prices, or when we have not heard from Stellar for a while. */
  current: boolean
  since: string | null
  until: string | null
  /** Every swap at the two places, also the ones we cannot price. */
  read: number
  places: { place: SwapPlace; checked: number; lost: number }[]
  /** Why the others were not checked: other coins, one step of a longer trade, or no price in those minutes. */
  notChecked: { otherCoins: number; partOfMore: number; noPrice: number }
  /** How many lost 0.5% or more, and at least ten cents. */
  lost: number
  /** What they lost together, in dollars with 7 decimals. */
  lostInAll: string
  /** The largest losses first. */
  worst: CheckedSwap[]
  /** The newest first. */
  latest: CheckedSwap[]
}

/** Where one account swapped. On Stellar's own exchange that is a payment that changes the coin on its way. */
export type AccountPlace = SwapPlace | "Stellar's own exchange" | 'another exchange'
export type AccountSwap = Omit<CheckedSwap, 'place'> & { place: AccountPlace }

/** What one account swapped lately, each swap next to what the same money was worth. */
export type AccountSwaps = {
  /** Null when we were asked by a transaction. Then we do not say whose account it is. */
  account: string | null
  until: string
  /** Everything after this moment was read. */
  since: string
  /** Why we went no further back: the account did nothing before, 90 days are enough, or there was too much to read. */
  stopped: 'start' | 'days' | 'much'
  /** Swaps between USDC, EURC and XLM that we could check, and what they brought in all, in dollars with 7 decimals. */
  checked: number
  worth: string
  /** The others: a coin that we do not follow or money that went on to somebody else, or no price in those minutes. */
  notChecked: { notFollowed: number; noPrice: number }
  /** How many lost 0.5% or more, and at least ten cents. */
  lost: number
  lostInAll: string
  worst: AccountSwap[]
  latest: AccountSwap[]
}

/** The account (G or M) or the transaction in what somebody pasted, also out of a link to an explorer. Null when there is none. */
export const accountIn = (text: string): string | null =>
  text
    .trim()
    .split(/[/?#\s]/)
    .findLast(part => /^(G[A-Z2-7]{55}|M[A-Z2-7]{68}|[0-9a-fA-F]{64})$/.test(part)) ?? null

/** Below ten cents, rounding looks like a loss. */
const LEAST = 1_000_000n
export const lostMoney = ({ lossBps, lost }: Pick<CheckedSwap, 'lossBps' | 'lost'>) => lossBps >= A_LOSS && BigInt(lost) >= LEAST

/** The least that Halley would have accepted: 0.5% below what it was worth next door. */
export const halleysMinimum = (fair: string) => ((BigInt(fair) * BigInt(10_000 - A_LOSS)) / 10_000n).toString()

/**
 * A real swap that somebody made on the real network. The payer had set a minimum, and it let a bad price through.
 * `pool` is what Soroswap's pool held just before. Stellar's own records of all of it are in `evidence/swaps`.
 */
export const REAL_LOSS = {
  tx: '63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0',
  at: '2026-12-24T21:36:57Z',
  place: 'Soroswap',
  from: 'EURC',
  to: 'USDC',
  paid: '3838130228',
  got: '3883502152',
  minimum: '3871851606',
  fair: '4096266746',
  lossBps: 519,
  lost: '212764594',
  pool: { EURC: '74481587988', USDC: '79472330407' },
  /** In the same ledger somebody else bought most of those euros from the pool, and sold them on. Both in dollars. */
  next: { tx: '6c1a3a9104d4b2256652fc5c9fb8daf8f8672c4fcc7ce10ce358508cdabfbc8b', paid: '3756461199', got: '3943223755' },
} as const satisfies CheckedSwap & { pool: Record<'EURC' | 'USDC', string>; next: { tx: string; paid: string; got: string } }
