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

/** How our price did with one limit. A swap "lost" when it brought 0.5% and ten cents less than on Stellar's own exchange. */
export type MarkScore = {
  /** The most that a swap may lose against our price, in hundredths of a percent. More is refused. */
  limitBps: number
  judged: number
  /** Refused, and it did lose. */
  rightlyRefused: number
  /** Refused, and it was fair. */
  wronglyRefused: number
  /** Let through, and it was fair. */
  rightlyPassed: number
  /** Let through, and it lost. */
  missed: number
  /** What the refused losses came to, in dollars with 7 decimals. */
  kept: string
}
/** One real swap, marked. */
export type MarkedSwap = {
  swap: CheckedSwap
  /** What our price said it would lose. Null when we had no price on Stellar in time. */
  saidBps: number | null
  /** The transaction on the test network with that price. It closed before the swap. */
  price: string | null
}
/** Halley's newest price, as it stands on Stellar's test network. */
export type PriceNow = {
  /** Dollars for one coin, such as "USDC 0.9997644 EURC 1.0675867 XLM 0.1107435". "?" where the sources did not agree. */
  note: string
  /** What the same coins last fetched on Stellar's own exchange, such as "EURC 1.0642516 XLM 0.1085001". "?" where nobody traded. */
  stellar?: string | null
  /** The transaction that carries both, and when Stellar closed it. */
  tx: string
  at: string
  /** Do not use it after this. */
  validUntil: string
}

/** Halley's price, written on Stellar's test network before the swap, marked by what every real swap then got. */
export type Marks = {
  /** Whose transactions on the test network carry the prices. */
  account: string
  since: string | null
  notes: number
  newest: { note: string; tx: string; at: string } | null
  scores: MarkScore[]
  /** The swaps from before we also looked at Stellar's own exchange, marked by the price outside alone. Null when there are none. */
  before: MarkScore[] | null
  /** Swaps for which no price of ours was on Stellar in time. */
  noPrice: number
  /** Every loss, and every swap that the wider limit would have refused. The newest first. */
  telling: MarkedSwap[]
  latest: MarkedSwap[]
}

/** A price older than this says nothing about a swap. */
export const NOTE_GOOD_FOR_MS = 180_000
const COINS = ['USDC', 'EURC', 'XLM'] as const
/** What we write on Stellar: dollars for one coin, 7 decimals. "?" where the sources did not agree. At most 64 letters. */
export const noteOf = (prices: Partial<Record<Coin, { usd: string | null }>>) =>
  COINS.map(coin => {
    const usd = prices[coin]?.usd
    if (!usd) return `${coin} ?`
    const seven = (BigInt(usd) / 10_000_000n).toString().padStart(8, '0') // it comes with 14
    return `${coin} ${seven.slice(0, -7)}.${seven.slice(-7)}`
  }).join(' ')
/** The same for Stellar's own exchange, where USDC is the money. */
export const stellarNoteOf = (rates: Record<'EURC' | 'XLM', bigint | null>) =>
  (['EURC', 'XLM'] as const)
    .map(coin => {
      const seven = rates[coin]?.toString().padStart(8, '0')
      return seven ? `${coin} ${seven.slice(0, -7)}.${seven.slice(-7)}` : `${coin} ?`
    })
    .join(' ')
function priceIn(note: string, coin: Coin) {
  const words = note.split(' ')
  const text = words[words.indexOf(coin) + 1]
  return text && /^\d+\.\d{7}$/.test(text) ? BigInt(text.replace('.', '')) : 0n
}

/**
 * What money is fairly worth: the lower of the price outside and the price on Stellar's own exchange. A coin can be a little
 * cheaper on Stellar than outside, and then no swap there can reach the price outside. But somebody could push Stellar's
 * price down on purpose, so it counts for 1% at most.
 */
export function lowerOf(outside: bigint, stellar: bigint) {
  const floor = (outside * 9_900n) / 10_000n
  return stellar >= outside ? outside : stellar > floor ? stellar : floor
}

/** What `paid` is worth in the other coin, by a written price. Null when it has no price for one of the two. */
export function worthBy(note: string, { from, to, paid }: Pick<RealSwap, 'from' | 'to' | 'paid'>, stellar?: string | null): bigint | null {
  const [a, b] = [priceIn(note, from), priceIn(note, to)]
  if (!a || !b) return null
  const outside = (BigInt(paid) * a) / b
  const here = (coin: Coin) => (coin === 'USDC' ? 10_000_000n : priceIn(stellar ?? '', coin))
  const [c, d] = [here(from), here(to)]
  return stellar && c && d ? lowerOf(outside, (BigInt(paid) * c) / d) : outside
}
/** What a written price says a swap loses, in hundredths of a percent. */
export function saidBy(note: string, swap: Pick<RealSwap, 'from' | 'to' | 'paid' | 'got'>, stellar?: string | null): number | null {
  const fair = worthBy(note, swap, stellar)
  return fair ? Number(((fair - BigInt(swap.got)) * 10_000n) / fair) : null
}
