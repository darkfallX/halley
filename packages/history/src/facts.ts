/** Prices have 14 decimals and amounts have 7. Both are whole numbers written as text. Times are seconds. */
type Seen = { at: number; ledger: number; tx: string }
export type Trade = Seen & { kind: 'trade'; amount: string; paid: string }
/** `sell` offers the coin, `buy` wants it. An amount of zero means the offer is gone. `price` is USDC for one coin. */
export type Offer = Seen & { kind: 'offer'; id: string; side: 'sell' | 'buy'; amount: string; price: string }
export type Feed = Seen & { kind: 'feed'; round: number; price: string }
/** Null means nobody saw it: it was not in this transaction, and we do not hold every ledger since it last was. */
export type Holds = { usdc: string | null; coin: string | null; shares: string | null }
export type Pool = Seen & Holds & { kind: 'pool' }
/** A pool for coins that are meant to be worth the same, and everything that decides what it pays. */
export type Stable = Seen & {
  kind: 'stable'
  pool: string
  coins: string[]
  decimals: number[]
  /** What its own books say it holds of each coin, in that coin's base units. */
  books: string[]
  /** In hundredths of a percent of what goes in. */
  fee: number
  /** The setting that the published formula calls A. */
  a: string
  /** Its swaps are switched off. */
  off: boolean
}
/** One swap in such a pool, from one of its coins to another. No rule needs it: it shows that our formula is the pool's own. */
export type Swap = Seen & { kind: 'swap'; pool: string; from: number; to: number; paid: string; got: string }
export type Fact = Trade | Offer | Feed | Pool | Stable | Swap

/** What went wrong and when. Kept apart from the facts, so that no rule can ever see it. */
export type Loss = Seen & {
  what: string
  usdc: string
  xlm: string
  /** What the pool held the moment before, from the same transaction. */
  before?: Holds
  /** When one of many pools was emptied: which one, and what left it, in that coin's base units. */
  emptied?: { pool: string; name: string; coin: string; decimals: number; amount: string }
}

export type Dataset = {
  schema: 1
  name: string
  title: string
  source: { archive: string; other: string[]; network: string }
  /** Ledgers we hold every one of, and single ledgers picked for a reason. Anything else was not looked at. */
  coverage: { every: { from: number; to: number }[]; picked: { why: string; count: number } | null }
  notes: string[]
  /** What was already true when the record starts, read from later ledgers that say when it was last changed. */
  opening: Fact[]
  facts: Fact[]
  losses: Loss[]
  /** Each file we read: ledger, close time, the network's own fingerprint of it, and our fingerprint of the file. */
  ledgers: [ledger: number, closed: number, hash: string, file: string][]
}
export type Sealed = { digest: string; data: Dataset }
