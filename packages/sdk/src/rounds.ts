/**
 * A round: somebody takes a private copy of the route, breaks one thing in secret, and the dollar has to find out what.
 * Everything here is public. No round holds a key, or a word that a visitor wrote.
 */

/** The public addresses of one private copy of the route. */
export type RouteCopy = {
  id: string
  /** Issues both coins, and is the only administrator of the pools, the prices and the rules. This is what the visitor takes over. */
  boss: string
  /** Carries the dollar. */
  carrier: string
  /** An ordinary payer, who does not ask us. */
  payer: string
  coins: { usd: string; eur: string }
  pools: { A: string; C: string }
  prices: [string, string]
  policy: string
  guard: string
  /** A contract that asks the registry before it trades. */
  treasury: string
  routes: { out: string; home: string }
}

/** What can be wrong with a place. */
export type Fault = 'pays less' | 'empty' | 'off price' | 'frozen' | 'silent' | 'lies'
/** One thing a visitor may do. `place` and `fault` are what Halley has to say about it. Both are null for changing nothing. */
export type RoundCard = { id: string; place: string | null; fault: Fault | null }
/** A break that only the visitor can sign. `hash` is what they sign, and what Stellar will call it if they send it. */
export type PreparedCard = { card: string; hash: string; unsigned: string }

export type OnStellar = { hash: string; ledger: number }
/** One leg that the dollar flew. */
export type PassedLeg = OnStellar & { leg: 'A' | 'C'; lap: number; paid: string; received: string }

/** What Halley says about one round. `fine` means that the dollar came home twice after somebody had changed something, or nothing. */
export type RoundAnswer = {
  round: string
  verdict: 'stopped' | 'fine' | 'unsure'
  place: string | null
  fault: Fault | null
  /** For a pool that cheats: how much less it paid, in hundredths of a percent. */
  short: number | null
  says: string
  /** The refused trip, which anyone can look up. */
  trip: (OnStellar & { code: number | null }) | null
  at: string
}
export type SignedAnswer = { answer: RoundAnswer; digest: string; signature: string }

/** `alarm` means that this check noticed something. `says` is its answer, in words. */
export type Look = { id: 'up' | 'prices' | 'offers' | 'dry-run' | 'counted'; says: string; alarm: boolean }

/** `got` is what arrived for the 100. Null when Stellar undid the payment, and the payer kept all of it. */
export type RoundPayment = OnStellar & { got: string | null; code: number | null }
export type TreasuryAnswer = OnStellar & { traded: boolean; code: number }

/**
 * What the visitor did, read from Stellar after our answer was given. `more` is how many other changes were made before that.
 * `short` is the size of a cheat, which only the visitor knew.
 */
export type Played = OnStellar & {
  what: 'card' | 'something else' | 'not taken'
  card: string | null
  short: number | null
  at: string
  more: number
}

/**
 * How a round ended. `found` and `left alone` are right. `missed`, `wrong`, `false alarm`, `unsure` and `no answer` are ours to
 * answer for. A round is `set aside` only when Stellar shows that something other than one card was played.
 */
export type Mark =
  'found' | 'left alone' | 'missed' | 'wrong' | 'false alarm' | 'unsure' | 'no answer' | 'set aside' | 'not taken' | 'not played'

export type Round = {
  id: string
  /** Goes up with every change, so that a page can ask for what is newer. */
  version: number
  state: 'opening' | 'your turn' | 'looking' | 'answered' | 'over'
  /** A test of our own. It is counted apart from those of everybody else. */
  ours: boolean
  takenAt: string
  /** A card counts until then. */
  until: string | null
  copy: RouteCopy
  /** What was proven before anybody could touch it: 100 came home, the registry was told, and so the treasury traded. */
  before: { lap: PassedLeg[]; told: OnStellar; treasury: TreasuryAnswer }
  /** The transaction that took the power of our own key away. */
  handOver: OnStellar | null
  cards: PreparedCard[] | null
  /** Where the dollar is now. Null once it has stopped. */
  now: { leg: 'A' | 'C'; lap: number; since: string } | null
  passed: PassedLeg[]
  /** When we saw that the visitor's account had sent something. We do not look at what it was before we have answered. */
  changedAt: string | null
  refusedAt: string | null
  /** What five ordinary checks said right after the change. */
  looks: Look[] | null
  answer: SignedAnswer | null
  /** The transaction that wrote the fingerprint of the answer on Stellar. */
  told: OnStellar | null
  /** Two payments of 100, checked and signed before the visitor could change anything, and sent after the answer. */
  payment: {
    leg: 'A' | 'C'
    promised: string
    arrives: string
    guarded: RoundPayment | null
    direct: RoundPayment | null
  } | null
  /** What the treasury does after it has read our answer. */
  treasury: TreasuryAnswer | null
  played: Played | null
  mark: Mark | null
  /** Why a round broke off. That is always our own fault. */
  problem: string | null
}

export type RoundInShort = Pick<Round, 'id' | 'ours' | 'takenAt' | 'mark'> & {
  /** Null while nothing was said, and for a round that nobody played. */
  says: string | null
  played: { card: string | null; short: number | null } | null
  /** From the moment the change was on Stellar until the answer. */
  seconds: number | null
}
export type RoundsScore = { marks: Partial<Record<Mark, number>>; seconds: { middle: number; worst: number } | null }
export type Rounds = {
  /** Copies that somebody can take right now. */
  ready: number
  /** Rounds that are being played now. */
  open: number
  /** Null when a copy is ready. */
  readyInSeconds: number | null
  cards: RoundCard[]
  watchers: { id: Look['id']; asks: string }[]
  cheat: { least: number; most: number; usual: number; tooSmall: number }
  /** The rounds of everybody else, and apart from them our own tests. */
  visitors: RoundsScore
  ours: RoundsScore
  latest: RoundInShort[]
}
