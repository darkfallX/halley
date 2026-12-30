/** Client for the Halley API. Uses only `fetch`, so it runs in browsers and in Node. */
import type { Round, Rounds } from './rounds.ts'
import { protectedBy } from './protect.ts'
import type { AccountSwaps, Marks, PriceNow, RealSwaps } from './swaps.ts'

export type * from './rounds.ts'
export * from './losses.ts'
export * from './swaps.ts'
export * from './may-pay.ts'
export * from './minimum.ts'
export * from './protect.ts'
export * from './secret.ts'

export type RunState =
  | 'REQUESTED'
  | 'VALIDATING'
  | 'PLANNED'
  | 'READY'
  | 'RUNNING'
  | 'RECONCILING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'BLOCKED'
  | 'FAILED'
  | 'RECOVERY_REQUIRED'
export const FINISHED: readonly RunState[] = ['COMPLETED', 'PARTIAL', 'BLOCKED', 'FAILED', 'RECOVERY_REQUIRED']

export type Stop = {
  step: string
  venue: string
  venueName: string
  fault: 'route' | 'ours'
  code: number | null
  reason: string
  /** The place that broke, and how. `place` is null when Halley could not tell. Older receipts do not have this. */
  found?: { place: string | null; fault: string | null; short?: number; says: string }
}
/**
 * Where the dollar stopped and why, as exactly as we know it. `place` is null when Halley looked and could not tell which place broke.
 * Then `why` only says where the dollar was.
 */
export function whereAndWhy({ step, venueName, reason, found }: Stop): { place: string | null; why: string } {
  if (!found) return { place: venueName, why: reason }
  if (found.place) return { place: found.place, why: found.says }
  const was = step === 'refusal' ? `It was home already, and its last check was at ${venueName}` : `It was on its way through ${venueName}`
  return { place: null, why: `${was}: ${reason}. ${found.says}` }
}
export type Leg = { name: string; hash: string; ledger: number; paid: string; received: string; floor: string; networkFee: string }
export type Report = {
  runId: string
  owner: string
  state: RunState
  legs: Leg[]
  /** `words`: what our guard answered, as Stellar's ledger took a fingerprint of it. With them, the code can be checked for good. */
  refusal: { hash: string; ledger: number; code: number; amount: string; networkFee: string; words?: string } | null
  stoppedAt: Stop | null
  /** Only when Halley itself stopped during the lap, and the dollar got home all the same: how long after it left. */
  homeAfter?: { seconds: number }
  accounting: { deployed: string; returned: string; principalDelta: string; returnBps: string; leftOver: string; networkFees: string }
}
export type Run = {
  id: string
  route: string
  state: RunState /** Its owner called it off. */
  cancelled: boolean
  amount: string
  public: boolean
  createdAt: string
  steps: { name: string; state: string }[]
  report: Report | null /** For a trip through a real app. */
  journey: JourneyReport | null /** For a Full Orbit. */
  orbit: OrbitReport | null
}

/** One amount of one coin moving in or out of one account. `coin` is "XLM" or "CODE:ISSUER". Out is negative. */
export type Move = { who: string; coin: string; atoms: string }
export type JourneyTx = {
  network: 'testnet' | 'arc-testnet'
  hash: string
  ledger: number
  ok: boolean
  sentBy: string
  fee: string | null
  moves: Move[]
}
export type JourneyStep = {
  name: string
  /** Whose app it was. */
  app: string
  what: string
  result: 'done' | 'refused, as it should be' | 'not possible here' | 'failed' | 'not reached'
  /** What would have stopped a bad result here: our guard, the network's own rule, or only the app. */
  protectedBy: string | null
  facts: Record<string, string>
  checks: { what: string; expected: string; found: string; ok: boolean; proof: Proof }[]
  tx: JourneyTx | null
  why: string | null
}
/** How a problem begins when nothing out there was to blame. */
export const OUR_SIDE = 'On our side: '
export const isOurs = (problem: string | null | undefined) => !!problem?.startsWith(OUR_SIDE)

export type JourneyReport = {
  runId: string
  route: string
  name: string
  state: RunState
  startedAt: string
  endedAt: string
  /** What we could not do here, and why. Never empty when something was left out. */
  missing: string[]
  steps: JourneyStep[]
  /**
   * The dollar this trip carried. `left` is null when it did not get to the end. Test prices can turn one dollar into
   * many, so whatever is above one is set aside and never carried on. Older reports do not have this.
   */
  dollar?: { account: string; arrived: string; left: string | null; setAside: string } | null
  limits: string[]
  problem: string | null
}
/** How one route has done lately, whoever ran it. `seconds` is the usual time of the trips that finished. */
export type RouteHistory = {
  route: string
  name: string
  tried: number
  completed: number
  seconds: number | null
  lastCompleted: string | null
  runs: { id: string; state: RunState; at: string; seconds: number | null }[]
}

/** `n` is how many were measured. Null when there were none. */
export type Times = { n: number; p50: number; p95: number; worst: number } | null
/** How everything has been running, straight from its own records. */
export type Operations = {
  from: string
  to: string
  hours: number
  laps: {
    everyMinutes: number | null
    /** Time slots that have passed, whether or not a lap was started in them. */
    due: number
    /** Of those, the slots in which a lap got home. */
    dueAndHome: number
    started: number
    home: number
    /** The route itself said no. */
    stopped: number
    ourFault: number
    travelling: number
    /** Slots in which no lap began, because nothing of ours was running. */
    skipped: { from: string; to: string; laps: number }[]
    /** Every lap that did not get home. None is left out. */
    failures: { id: string; at: string; whose: 'route' | 'ours'; why: string }[]
    seconds: Times
  }
  /** The same for the Full Orbits that fly by themselves. */
  orbits: {
    everyMinutes: number | null
    due: number
    dueAndHome: number
    started: number
    home: number
    /** An app stopped the dollar. */
    stopped: number
    ourFault: number
    notSent: number
    travelling: number
    failures: { id: string; at: string; how: OrbitVerdict['how']; place: string | null; why: string }[]
    seconds: Times
    /** Every trip to each real app in those orbits. `dropped` are the ones that ended because of us, so they say nothing about it. */
    apps: { place: string; worked: number; stopped: number; dropped: number }[]
  }
  /** From sending a transaction to a definite answer, in seconds. Every route is in here. */
  settling: Times
  /** In units of 0.0000001 XLM (fees) and 0.0000001 test dollars (lost on the way). Public laps only. */
  cost: { laps: number; feesTotal: string; feesPerLap: string | null; lostTotal: string; lostPerLap: string | null }
  /** `refused` are the ones that a trip sent to be turned down by Stellar, and that were. They cost a fee and move nothing. */
  transactions: {
    sent: number
    landed: number
    refused: number
    failed: number
    expired: number
    waiting: number
    oldestWaitingSeconds: number | null
  }
  /** Runs of every kind that a stopped worker left part way, and how they were closed. */
  recovered: { id: string; route: string; at: string; closedAs: string }[]
  crossings: { began: number; arrived: number; onTheWay: number; oldestOnTheWaySeconds: number | null }
  watcher: { looks: number; withProblems: number; longestGapSeconds: number | null }
  /** `noticedAfter` is the time from the end of the lap that stopped to the alert. */
  alerts: { key: string; title: string; started: string; ended: string | null; noticedAfter: number | null }[]
  upSeconds: number
  readyAccounts: number
  /** What pays for all this, in units of 0.0000001 XLM. Null when we could not look. */
  funds: { account: string; xlm: string } | null
}
export type Ready = {
  ready: boolean
  problems: string[]
  settingUp: Status['settingUp']
  upSeconds: number
  /** In bytes. Null if nothing is kept on a disk. */
  disk: { free: number; size: number } | null
  /** In bytes: what this program uses now, and the most it has used since it started. */
  memory: { used: number; most: number }
  /** Seconds of processor time that this program has used since it started. */
  cpuSeconds: number
}

/** One thing we keep an eye on. `good: null` means that we cannot tell. */
export type Signal = {
  key: string
  network: 'testnet' | 'mainnet' | 'halley'
  place: string
  size: string | null
  severity: 'stopped' | 'would stop' | 'warning' | 'lost sight'
  good: boolean | null
  title: string
  detail: Record<string, unknown>
  /** What to add to the detail when this ends an incident. */
  closing?: Record<string, unknown>
}
/** `halley` incidents are about us, not about Stellar or any app on it. */
export type Incident = Omit<Signal, 'good' | 'closing'> & { id: string; started: string; lastSeen: string; ended: string | null }
export type AlertMessage =
  { type: 'alert'; what: 'started' | 'still going' | 'over'; incident: Incident } | { type: 'hello'; challenge: string }
export type Subscription = {
  id: string
  url: string
  network: string | null
  active: boolean
  deliveries: {
    id: string
    kind: string
    state: 'waiting' | 'sent' | 'given up'
    attempts: number
    lastError: string | null
    at: string
    incident: string
  }[]
}

/** What the registry on Stellar says about the public dollar. Two of our three reporters signed it. */
export type Health = {
  good: boolean
  why: string | null
  measuredLedger: number | null
  expiresLedger: number | null
  readAtLedger: number
  lap: string | null
}
export type LegInfo = {
  id: string
  route: string
  name: string
  /** `trip` moves test money through apps. `trial` trades on test pools made for it, and brings its own coins. */
  kind: 'trip' | 'trial'
  /** Must have ended well first, because this leg spends what it brought back. */
  after: string[]
  /** True for the legs that carry the one dollar. Every other leg has money of its own. */
  carries: boolean
}
export type OrbitLeg = LegInfo & {
  result: 'completed' | 'stopped' | 'could not finish' | 'not started'
  why: string | null
  /** Its own run or plan. `signed` is the hash of its signed list of files. */
  child: { id: string; state: string; signed: string | null } | null
  brought: string | null
  left: string | null
  transactions: number
}
export type OrbitReport = {
  schema: 1
  runId: string
  state: RunState
  startedAt: string
  endedAt: string
  /** What the registry said when the orbit set off. */
  health: Health | null
  dollar: {
    account: string
    started: string
    ended: string | null /** The leg it did not come back from. */
    stoppedAt: string | null
    setAside: string
  } | null
  legs: OrbitLeg[]
  counts: { eligible: number; attempted: number; completed: number }
  /** Every coin on every network, on its own. They are never added together. Trials are not in here. */
  totals: { network: string; coin: string; decimals: number; transactions: number; sent: string; received: string }[]
  /** Money whose end we do not know yet. */
  pending: string[]
  /** What is left behind, or was never covered. */
  remaining: string[]
  missing: string[]
  limits: string[]
}
/**
 * Did the one dollar of a Full Orbit get home? `stopped` is only said when an app stopped it. `not sent` means that we kept it
 * back, before it set off or on the way.
 */
export type OrbitVerdict = {
  how: 'home' | 'stopped' | 'our fault' | 'not sent' /** The app it was at, or would have gone to next. Null if it got home. */
  place: string | null
  why: string | null
}
/** A Full Orbit that flew by itself, with nobody asking. */
export type OrbitNews = Omit<OrbitVerdict, 'how'> & {
  id: string
  at: string
  how: OrbitVerdict['how'] | 'flying'
  seconds: number | null
  /** What went out and what came home, in units of 0.0000001 test USDC. */
  started: string | null
  ended: string | null
  /** The dollar's own trips and the trials beside it, together. */
  parts: { completed: number; all: number } | null
}
/** What there is to check about a run, a plan or an experiment, and about each of its parts. */
export type Evidence = {
  id: string
  kind: 'run' | 'plan' | 'experiment'
  name: string
  state: string
  signed: string | null
  parts: Evidence[]
  /** Not every kind of receipt goes to the notary, and a new one waits a few seconds for its turn. */
  stamp?: Stamp | null
}
/** The notary contract checked a quantum-safe signature (ML-DSA-65) of a receipt, and wrote on Stellar that it did. */
export type Stamp = {
  contract: string
  /** The sha256 of the public key that signed. */
  signer: string
  /** The sha256 of the receipt's manifest.json. */
  receipt: string
  /** Null when somebody else had brought the same receipt to the notary first. */
  tx: string | null
  ledger: number
}
/** Signed files that came with this copy of Halley. */
export type RecordedEvidence = Pick<Evidence, 'id' | 'kind' | 'name'>
/** One real coin, seen read-only. Null means that we could not find out. */
export type CoinLook = {
  code: string
  issuer: string
  company: string
  kind: 'stablecoin' | 'treasury'
  /** False means that we have only the issuer's own word for who they are. */
  confirmed: boolean
  proof: string
  from: string
  holders: number | null
  supply: string | null
  mustApproveHolders: boolean | null
  canFreeze: boolean | null
  canTakeBack: boolean | null
  lookalikes: number | null
  biggestLookalike: { issuer: string; holders: number; supply: string } | null
  for100Usdc: string | null
  backToUsdc: string | null
  why: string | null
}
/** Left: it is gone from one side. Approved: Circle has signed for it. Arrived: it is there. */
export type Crossing = {
  run: string
  direction: string
  amount: string
  recipient: string
  state: 'left' | 'approved' | 'arrived'
  left: string
  arrived: string | null
  at: string
}
export type JourneyInfo = { id: string; name: string; apps: string[]; about: string; steps: { name: string; app: string; what: string }[] }
export type RunEvent = { seq: number; kind: string; at: string; body: Record<string, unknown> }
export type Status = {
  network: string
  dollar: 'home' | 'travelling' | 'stopped' | 'unknown'
  /** A lap is on its way right now, whatever the last one showed. */
  travelling: boolean
  /** Set when money did not add up. No lap leaves until a person has looked. */
  onHold: { run: string; why: string; since: string } | null
  /** The last lap that told us something about the route. */
  lastLap: Run | null
  /** Most recent lap that brought the dollar home. */
  lastHome: string | null
  /** `how` tells a real stop from a lap that we dropped ourselves. */
  laps: { state: RunState; at: string; id: string; how: 'home' | 'stopped' | 'our fault' | 'flying' }[]
  everyMinutes: number | null
  /** All the way back to the first public lap: how many were due by now, how many of those got home, and how many never left. */
  record: { since: string; due: number; home: number; neverLeft: number } | null
  /** The long way round: a Full Orbit through real apps, which also flies by itself, only less often. Newest first. */
  orbits: { everyMinutes: number | null; next: string | null; latest: OrbitNews[] }
  waiting: number
  readyAccounts: number
  /** A new copy of Halley first makes its own test pools. Null once that is done. */
  settingUp: { done: number; of: number /** What went wrong at the last try. It tries again by itself. */; problem: string | null } | null
}
/** What this copy of Halley uses on the test network, and the key it signs receipts with. */
export type Addresses = {
  policy: string
  guard: string
  registry: string
  treasury: string
  connected?: { agentLimit: string }
  evidenceKey: string
}

/**
 * - `healthy`: it would work, inside our limits
 * - `degraded`: it would work, but part of the place is switched off
 * - `unsafe_under_policy`: it would lose more than we allow
 * - `unavailable`: the place said no
 * - `stale`: our data was too old or did not line up
 * - `unknown`: we could not find out, which says nothing about the place
 */
export type PaperState = 'healthy' | 'degraded' | 'unsafe_under_policy' | 'unavailable' | 'stale' | 'unknown'
/**
 * - `below_floor`: it would lose more than we allow. `too_good`: it offers suspiciously much
 * - `no_depth`: the market is too small. This is never about your balance: no account is checked
 * - `too_large`: over a fixed limit, such as the guard's or the pool's
 * - `whole_trip`: each stop was fine, but together they lose too much
 * - `no_price`, `no_answer`: we could not tell
 */
export type StopReason =
  'below_floor' | 'too_good' | 'no_depth' | 'too_large' | 'frozen' | 'refused' | 'whole_trip' | 'below_minimum' | 'no_price' | 'no_answer'
/** Amounts are whole base units with 7 decimals. A loss below zero is a gain. */
export type PaperStop = {
  venue: string
  from: string
  to: string
  /** `quoted` by the contract or exchange itself, or worked out from the contract's own numbers. */
  basis: 'quoted' | 'calculated'
  paid: string
  received: string | null
  fair: string | null
  lossBps: number | null
  via: string[]
  state: PaperState
  /** Whose problem it is, when there is one. */
  fault: 'market' | 'prices' | 'ours' | null
  reason: StopReason | null
  why: string | null
}
/** What one look says about one thing, and why. */
export type Verdict = Pick<Trip, 'state' | 'stoppedAt' | 'reason' | 'why'>
/** One amount, followed from the first stop to the last, or to where it stops. */
export type Trip = {
  amount: string
  state: PaperState
  returned: string | null
  lossBps: number | null
  stoppedAt: string | null
  reason: StopReason | null
  why: string | null
  stops: PaperStop[]
}
export type PaperLap = { route: string; name: string } & Trip
export type Price = { usd: string | null; used: { source: string; usd: string; at: number }[]; rejected: { source: string; why: string }[] }
/** One read-only look at the real network. Nothing was sent, and no real money moved. */
export type Observation = {
  network: 'mainnet'
  kind: 'read-only'
  at: string
  provider: string | null
  skippedProviders: string[]
  ledgers: { from: number; to: number } | null
  /** Set when Stellar itself closed no ledger for a while, by the word of Horizon and of a provider. */
  stopped?: { ledger: number; closedAt: string }
  prices: Record<string, Price>
  /** What the company behind each coin can do to someone who holds it. Null if we could not find out. */
  issuers: Record<string, { mustApproveHolders: boolean; canFreeze: boolean; canTakeBack: boolean } | null>
  laps: PaperLap[]
  /** Contracts whose code is no longer the code we looked at. */
  changedCode: string[]
  /** Contracts with something in Stellar's archive. The next trade brings it back, and pays a little for it. */
  archived?: string[]
  problems: string[]
  inputs: { from: string; sha256: string }[]
}
/** `whole` is false once its details were let go, a day later. The digest is that of the whole look. */
export type SavedLook = { digest: string; whole: boolean; look: Observation }
/** The steady answer about one thing we watch. */
export type Watched = {
  now: PaperState
  /** Changes only after 2 bad looks in a row, or 3 good ones. */
  confirmed: 'good' | 'bad' | 'unknown'
  /** While it is bad: the look that began it, and the newest one that said no. A good look since then wipes out neither. */
  bad: { first: BadLook; last: BadLook } | null
}
export type RouteWatch = Watched & {
  route: string
  name: string
  amount: string
  /**
   * Less gets home this way, and this much has not for a whole day. So the way is too small for it, which is not news.
   * Null means that it would stop, and that we cannot say yet if that is new.
   */
  limit: boolean | null
  /** In how many of the last 24 hours a look said that this much would lose too much this way, or not fit. */
  hoursTooMuch: number
}
/** One "no": when, where and why. `observation` is the digest of the look that saw it. */
export type BadLook = { at: string; observation: string } & Omit<Verdict, 'state'>
export type Mirror = {
  latest: Observation | null
  digest: string | null
  /** False when our newest looks are too old, or told us nothing. Then no way is called good or bad. */
  current: boolean
  /** When a look last told us anything. Null if none of the newest ten did. */
  lastSight: string | null
  routes: RouteWatch[]
  /** Is USDC still worth about one dollar? */
  dollar: Watched
  /** Does Stellar itself still close ledgers? */
  stellar: Watched
  looks: number
  since: string | null
  events: { saved: number; lastLedger: number | null; gaps: { from: number; to: number }[] }
}

export type CapacityPoint = Trip & {
  verdict: 'pass' | 'fail' | 'unknown'
  /** How much worse the rate is than for the smallest amount tried. Part of the loss, not on top of it. */
  priceImpactBps: number | null
}
export type CapacityCandidate = {
  id: string
  name: string
  points: CapacityPoint[]
  /** Unbroken runs of amounts that passed. */
  passing: { from: string; to: string }[]
  /** The largest amount that passed. Null if none did. */
  largestPassing: string | null
  /** The smallest larger amount that failed. Null means no limit was found up to the largest amount tried. */
  firstFailing: string | null
  limitedBy: { venue: string | null; reason: StopReason | null; why: string | null } | null
  /** `exact`: right to the last digit. `sampled`: amounts between two tries were not checked. `incomplete`: some answers were missing. */
  certainty: 'exact' | 'sampled' | 'incomplete'
  /** The answer for the exact amount you asked about. */
  asked: CapacityPoint | null
  toReceive: {
    wanted: string
    send: string | null
    lossBps: number | null
    verdict: 'pass' | 'fail' | 'unknown'
    why: string | null
  } | null
  /** Where our maths was compared with the contract's own answer. */
  checks: { what: string; amount: string; ours: string; theirs: string; match: boolean }[]
}
export type CapacityQuestion = {
  network: 'mainnet' | 'testnet'
  from: string
  to: string
  amount?: string
  receive?: string
  atLeast?: string
  maxLossBps?: number
}
/** How much can safely go from one coin to another, or round and home again. Nothing is sent, and no account is checked. */
export type SavedCapacity = { id: string; digest: string; report: CapacityReport }
export type CapacityReport = {
  network: 'mainnet' | 'testnet' | 'model'
  from: string
  to: string
  at: string
  ledgers: { from: number; to: number } | null
  limits: { stopLossBps: number; tripLossBps: number }
  question: { amount: string | null; receive: string | null; atLeast: string | null }
  prices: Record<string, Price>
  /** Best first. */
  candidates: CapacityCandidate[]
  best: string | null
  problems: string[]
}

/** `amount` is a plain number as text, such as "1000". `maxLoss` is in percent of a fair price, such as "0.5", and at most 3. */
export type SendQuestion = { from: string; to: string; amount: string; maxLoss?: string }
/** What one place offers for exactly that amount. All amounts here are plain numbers as text, with 7 decimals. */
export type SendPlace = {
  id: string
  name: string
  answer: 'yes' | 'no' | 'cannot tell'
  why: string | null
  arrives: string | null
  /** Percent below a fair price. Below zero, it is better than fair. */
  loss: number | null
  /** Every coin on the way, first and last included. `issuer` is null for XLM. */
  path: { code: string; issuer: string | null }[]
  /** The contract to trade with. Null on Stellar's own exchange, where a path payment does it. */
  contract: string | null
}
/**
 * May this much go this way now? Only `go` is a yes, only until `validUntil`, and it is a quote, not a promise. Put
 * `atLeast` in destMin for strict-send path payments. Verify the actual output for swaps. The place and its terms are null unless the answer is `go`.
 */
export type MaySend = {
  network: 'mainnet'
  question: { from: string; to: string; amount: string; maxLoss: number }
  answer: 'go' | 'wait' | 'cannot tell'
  /** One plain sentence. */
  why: string
  place: string | null
  contract: string | null
  path: SendPlace['path'] | null
  arrives: string | null
  /** The least to accept. Less than this would lose more than `maxLoss`. */
  atLeast: string | null
  loss: number | null
  at: string
  validUntil: string
  /** The oldest ledger that this answer rests on. Null when we saw none. */
  ledger: number | null
  /** What every place offered, best first. */
  places: SendPlace[]
  /** Set when this much is too much but less would go: the page that says how much can. */
  smaller: string | null
}

/**
 * How we know something:
 * - `settled`: a transaction that went through
 * - `recorded refusal`: a transaction that went through and says no, moving nothing
 * - `failed on-chain`: a transaction the network ran and then undid completely
 * - `simulated`: the network's answer to "what would happen", with nothing sent
 * - `read`: balances and other contract data, read from the network
 * - `our program`: what our own software did or said. Nobody else can check this one on Stellar
 */
export type Proof = 'settled' | 'recorded refusal' | 'failed on-chain' | 'simulated' | 'read' | 'our program'
/** `control` has no fault. `careless` meets the fault with no protection. `halley` meets the same fault with it. */
export type Arm = 'control' | 'careless' | 'halley'
export type Moment = { at: string; who: Arm | 'lab'; what: 'setup' | 'fault' | 'act' | 'see' | 'restore'; text: string; hash?: string }
export type Check = {
  who: Arm | 'lab'
  what: string
  expected: string
  found: string
  ok: boolean
  proof: Proof
  hash?: string
  /** For a recorded refusal: the contract's answer, as Stellar's ledger took a fingerprint of it. */
  words?: string
}
export type ScenarioInfo = {
  id: string
  title: string
  /** What is broken on purpose. */
  fault: string
  /** What should happen if Halley works. */
  expect: string
  /** What the experiment can touch. */
  touches: string
  /** Roughly how long it takes. */
  seconds: number
}
/** `your turn`: a plan of your own that waits for you to choose. */
export type ExperimentState = 'waiting' | 'running' | 'your turn' | 'as expected' | 'not as expected' | 'could not finish'
export type ExperimentReport = {
  schema: 1
  id: string
  scenario: string
  network: string
  seed: string
  startedAt: string
  finishedAt: string
  state: ExperimentState
  /** Contracts made for this experiment alone. Only these could be broken. */
  made: Record<string, string>
  outcome: Partial<Record<Arm, string>>
  checks: Check[]
  timeline: Moment[]
  /** What this does not show. */
  limits: string[]
  /** Our own problem, if one stopped the experiment. It says nothing about the scenario. */
  problem: string | null
  /** Only for a plan of your own. */
  plan?: PlanTerms & { offers: Offer[]; choice: { place: string; atLeast: string } | null }
}

/** Where the numbers of a plan come from. */
export type PlanBasis =
  | { kind: 'our test case' }
  /** An answer about the real network, or about our test pools. Our pools then pay exactly what each place offered. */
  | { kind: 'capacity'; report: string; digest: string; network: string; at: string; from: string; to: string }
  /** A second from a recorded incident. `changed` says what we made up, if anything. */
  | { kind: 'moment'; dataset: string; moment: string; record: string; at: string; changed: string | null }
/** One test pool, and what it stands for. It holds [ODUSD, ODEUR]. */
export type Place = { id: string; name: string; standsFor: string; holds: [string, string] }
export type PlanTerms = {
  title: string
  basis: PlanBasis
  sells: 'ODUSD' | 'ODEUR'
  amount: string
  /** What each of the two price sources says one coin sold is worth, with 7 decimals. */
  prices: [string, string]
  places: Place[]
  /** The place that is asked first, with its answer written on Stellar. */
  first: string
  notes: string[]
}
/** What our guard says about one place right now. Code 0 means yes. */
export type Offer = {
  place: string
  name: string
  code: number
  why: string | null
  receives: string /** The least you would accept there. Less than this, and the trade is undone. */
  atLeast: string | null
}
export type Approval = { digest: string; place: string; atLeast: string; expires: string }
export type Plan = {
  id: string
  state: ExperimentState
  createdAt: string
  terms: PlanTerms
  /** Empty until the guard has answered. */
  offers: Offer[]
  /** Names exactly what you were shown. Send it back to approve one of the places. */
  offerDigest: string | null
  approval: Approval | null
  timeline: Moment[]
  report: ExperimentReport | null
}
/** Start from nothing (our own two pools), from an answer about how much can go, or from a moment in a recorded incident. */
export type PlanQuestion = { amount?: string; capacity?: string; dataset?: string; moment?: string; first?: string }
/** One finished plan. `better` is how much more the approved place paid than the first one would have. */
export type Comparison = {
  id: string
  at: string
  title: string
  basis: PlanBasis
  sells: PlanTerms['sells']
  amount: string
  first: { place: string; receives: string; code: number } | null
  used: { place: string; receives: string; code: number } | null
  better: string | null
  state: ExperimentState
}
export type Experiment = {
  id: string
  scenario: string
  state: ExperimentState
  createdAt: string
  timeline: Moment[]
  report: ExperimentReport | null
}

/** Times are in seconds. A rule says one thing for a stretch, and `why` is what started it. */
export type RuleReplay = {
  id: string
  name: string
  /** `ours` was set before we looked at the incident. `afterwards` was designed knowing what happened, so it proves less. */
  origin: 'common practice' | 'what the pool did' | 'ours' | 'afterwards'
  stretches: { from: number; to: number; state: 'ok' | 'alarm' | 'cannot tell'; why: string }[]
  firstAlarm: { at: number; why: string; beforeFirstLoss: number | null } | null
  /** What the rule said just before each loss. */
  atLosses: { refused: number; allowed: number; unsure: number }
}
/** A recorded incident, played back. `delay` is how many seconds the news took to reach us. */
export type Replay = {
  dataset: string
  record: string
  from: number
  to: number
  delay: number
  losses: number
  firstLoss: number | null
  rules: RuleReplay[]
  /** Only when a whole kind of pools was hit. */
  kind?: KindReplay
  digest: string
}
/** One pool that was emptied. Amounts are in base units of `coin`. */
export type EmptiedPool = {
  pool: string
  name: string
  coin: string
  decimals: number
  at: number
  /** What it held a second before, and what left it. */
  held: string
  left: string
  /** What a swap of about a dollar would have brought back, a second before and right after. In hundredths of a percent of what went in. */
  back: { before: number; after: number }
}
/** What happened when a whole kind of pools was hit, one after another. Times are in seconds. */
export type KindReplay = {
  emptied: EmptiedPool[]
  /** When it was known that the first pool pays nothing: by a watch that never looks away, and the latest start of the second bad look of one like ours. */
  known: { at: number; byOurs: number; beforeSecond: number; byOursBeforeSecond: number }
  /**
   * The pools that were not emptied: how many ran dry all the same before the switch, and how many had none of some coin
   * since before we looked. `quietByStart` of those still held another coin, so a watch that had once seen them pay
   * would have raised a false alarm.
   */
  others: { pools: number; falseAlarms: number; emptyAllAlong: number; quietByStart: number }
  /** When swaps were switched off, and on how many pools. */
  off: { from: number; to: number; pools: number }
}
/** A moment that can be traded through on test pools. */
export type ReplayMoment = { id: string; title: string; at: number; basis: string; changed: string | null }
export type Loss = { at: number; what: string; usdc: string; xlm: string }
export type DatasetInfo = {
  name: string
  title: string
  digest: string
  source: { archive: string; other: string[]; network: string }
  notes: string[]
  facts: number
  losses: number
  ledgers: { first: number; last: number; count: number }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export class Halley {
  readonly base: string
  #token: string | null = null
  constructor(base = '') {
    this.base = base.replace(/\/$/, '')
  }

  status = () => this.#get<Status>('/v1/status')
  addresses = () => this.#get<Addresses>('/v1/addresses')
  /** The latest read-only look at the real network. */
  mirror = () => this.#get<Mirror>('/v1/mirror')
  /** Seven days of real swaps that other people made, and which of them lost money. */
  swaps = () => this.#get<RealSwaps>('/v1/swaps')
  /** Our prices, written on Stellar beforehand, and how every real swap marked them. */
  marks = () => this.#get<Marks>('/v1/marks')
  /** The newest price that several sources agreed on. */
  price = () => this.#get<PriceNow>('/v1/price')
  /**
   * Raises the least that a swap may bring to what it is worth now, before anybody signs it. The payment stays on your side: only a
   * price is fetched. If the place then pays less, Stellar cancels the swap and the money stays where it is.
   */
  protect = async (transaction: string, maxLoss = 0.5) => {
    // Nobody is asked for a price before we know that it is a swap.
    const seen = protectedBy(null, transaction, maxLoss)
    return seen.swap ? protectedBy(await this.price().catch(() => null), transaction, maxLoss) : seen
  }
  /** What one account on the real network swapped lately, and what it lost. Ask by account (G…) or by one of its swaps (the transaction). */
  accountSwaps = (who: string) => this.#get<AccountSwaps>(`/v1/accounts/${encodeURIComponent(who)}/swaps`)
  /** One look at the real network, by the digest that an incident points to. */
  look = (digest: string) => this.#get<SavedLook>(`/v1/mirror/looks/${digest}`)
  /** How much can safely go this way right now? Amounts are plain numbers as text, such as "2500.5". */
  capacity = (question: CapacityQuestion) => this.#send<SavedCapacity>('/v1/capacity', question)
  /** May this much go this way now? It sends nothing. Only `answer: 'go'` is a yes, and only until `validUntil`. */
  maySend = (question: SendQuestion, signal?: AbortSignal) => this.#get<MaySend>(`/v1/send?${new URLSearchParams(question)}`, signal)
  savedCapacity = (id: string) => this.#get<SavedCapacity>(`/v1/capacity/${id}`)
  run = (id: string) => this.#get<Run>(`/v1/runs/${id}`)
  scenarios = async () => (await this.#get<{ scenarios: ScenarioInfo[] }>('/v1/scenarios')).scenarios
  experiment = (id: string) => this.#get<Experiment>(`/v1/experiments/${id}`)
  /** The signed files of a finished experiment. */
  experimentEvidence = (id: string) => this.#get<Record<string, string>>(`/v1/experiments/${id}/evidence`)

  /** Is a private copy of the route ready to be broken, and how have the rounds gone so far? */
  rounds = () => this.#get<Rounds>('/v1/rounds')
  /** Takes a copy. `key` is a public key that you made. Only the secret one that goes with it can change anything in the copy. */
  takeCopy = (key: string, ours = false) => this.#send<{ id: string }>('/v1/rounds', { key, ours })
  /** With `after`, it waits some seconds for something newer than that version. `cards: false` leaves out the prepared transactions. */
  round = (id: string, o: { after?: number; cards?: boolean } = {}) =>
    this.#get<Round>(`/v1/rounds/${id}?${new URLSearchParams({ after: `${o.after ?? 0}`, cards: o.cards === false ? 'no' : 'yes' })}`)

  /** Breaks something on purpose, on test contracts made just for this. */
  async startExperiment(scenario: string, key: string = crypto.randomUUID()): Promise<{ id: string; created: boolean }> {
    return this.#send('/v1/experiments', { scenario }, { authorization: `Bearer ${await this.#pass()}`, 'idempotency-key': key })
  }

  /** Rebuilds a question on test pools: your own amount, a capacity answer, or a moment from an incident. */
  async startPlan(question: PlanQuestion = {}, key: string = crypto.randomUUID()): Promise<{ id: string; created: boolean }> {
    return this.#send('/v1/plans', question, { authorization: `Bearer ${await this.#pass()}`, 'idempotency-key': key })
  }
  plan = (id: string) => this.#get<Plan>(`/v1/plans/${id}`)
  /** Approves one place exactly as `plan` offered it. Nothing is traded until `executePlan`. */
  async approvePlan(plan: Pick<Plan, 'id' | 'offerDigest'>, place: string): Promise<Approval> {
    return this.#send(
      `/v1/plans/${plan.id}/approve`,
      { digest: plan.offerDigest, place },
      { authorization: `Bearer ${await this.#pass()}` },
    )
  }
  async executePlan(id: string): Promise<{ id: string }> {
    return this.#send(`/v1/plans/${id}/execute`, {}, { authorization: `Bearer ${await this.#pass()}` })
  }
  /** The recorded incidents, where they came from and what they leave out. */
  datasets = async () => (await this.#get<{ datasets: DatasetInfo[] }>('/v1/datasets')).datasets
  replay = (dataset: string, delay = 5) =>
    this.#send<{ replay: Replay; scenarios: ReplayMoment[]; losses: Loss[] }>('/v1/replays', { dataset, delay })
  /** How every route has done lately. */
  routes = async () => (await this.#get<{ routes: RouteHistory[] }>('/v1/routes')).routes
  /** How the laps have been running since then: due, home, failed, how long and what it cost. */
  operations = (since: { hours: number } | { from: string } = { hours: 24 }) =>
    this.#get<Operations>(
      `/v1/operations?${new URLSearchParams(Object.fromEntries(Object.entries(since).map(([k, v]) => [k, String(v)])))}`,
    )
  comparisons = async () => (await this.#get<{ comparisons: Comparison[] }>('/v1/comparisons')).comparisons

  incidents = async (o: { open?: boolean; network?: Signal['network'] } = {}) =>
    (
      await this.#get<{ incidents: Incident[] }>(
        `/v1/incidents?${new URLSearchParams(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])))}`,
      )
    ).incidents
  /** All that are still open, however long ago they began, and after them the newest that are over. */
  async openFirst(): Promise<Incident[]> {
    const [open, newest] = await Promise.all([this.incidents({ open: true }), this.incidents()])
    return [...new Map([...open, ...newest].map(i => [i.id, i])).values()]
  }
  /** Your address must answer our first message by repeating its word. Check every message with `readAlert`. */
  async subscribe(url: string, network?: Signal['network']): Promise<{ id: string; token: string }> {
    return this.#send('/v1/subscriptions', { url, ...(network ? { network } : {}) }, { authorization: `Bearer ${await this.#pass()}` })
  }
  async unsubscribe({ id, token }: { id: string; token: string }): Promise<void> {
    const answer = await fetch(`${this.base}/v1/subscriptions/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })
    if (!answer.ok) throw await problem(answer)
  }

  /** Stops a lap or trip of yours that has not started yet. A Full Orbit starts nothing more. */
  async cancel(id: string): Promise<{ cancelled: string }> {
    return this.#send(`/v1/runs/${id}/cancel`, {}, { authorization: `Bearer ${await this.#pass()}` })
  }

  /** Starts a lap. Repeating it with the same key gives back the same lap. */
  async startLap(amount = '1', key: string = crypto.randomUUID()): Promise<{ id: string; created: boolean }> {
    return this.#send('/v1/runs', { route: 'R01', amount }, { authorization: `Bearer ${await this.#pass()}`, 'idempotency-key': key })
  }

  /** The trips through real apps. */
  journeys = async () => (await this.#get<{ journeys: JourneyInfo[] }>('/v1/journeys')).journeys
  /** The dollar goes through every app in turn, with everything else beside it. Takes several minutes. */
  async startOrbit(key: string = crypto.randomUUID()): Promise<{ id: string; created: boolean }> {
    return this.#send('/v1/runs', { route: 'R10' }, { authorization: `Bearer ${await this.#pass()}`, 'idempotency-key': key })
  }
  /** What can be checked straight away, before anything has run here. */
  recorded = async () => (await this.#get<{ recorded: RecordedEvidence[] }>('/v1/evidence')).recorded
  evidence = (id: string) => this.#get<Evidence>(`/v1/evidence/${id}`)
  /** Every signed file. The parts of a Full Orbit are in folders named after each leg. */
  evidenceFiles = (id: string) => this.#get<Record<string, string>>(`/v1/evidence/${id}/bundle`)
  crossings = async () => (await this.#get<{ crossings: Crossing[] }>('/v1/crossings')).crossings
  async startJourney(route: string, key: string = crypto.randomUUID()): Promise<{ id: string; created: boolean }> {
    return this.#send('/v1/runs', { route }, { authorization: `Bearer ${await this.#pass()}`, 'idempotency-key': key })
  }

  /** The signed receipt. It is made just after a lap's last event, so this waits a few seconds for it. */
  async receipt(id: string): Promise<Record<string, string>> {
    for (let tries = 1; ; tries++) {
      try {
        return await this.#get(`/v1/runs/${id}/receipt`)
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'NO_RECEIPT') || tries === 20) throw error
        await new Promise(done => setTimeout(done, 250))
      }
    }
  }

  /** Every event of a lap, in order, until it finishes. Reconnects where it left off. What came after its end is told too. */
  async *watch(id: string, after = -1): AsyncGenerator<RunEvent> {
    for (let [failures, over] = [0, false]; !over; ) {
      try {
        const answer = await fetch(`${this.base}/v1/runs/${id}/events`, { headers: { 'last-event-id': String(after) } })
        if (!answer.ok || !answer.body) throw await problem(answer)
        let text = ''
        // Not every browser can loop over a stream, so it is read by hand.
        const reader = answer.body.pipeThrough(new TextDecoderStream()).getReader()
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          text += part.value
          for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
            const data = /^data: (.*)$/m.exec(text.slice(0, end))?.[1]
            text = text.slice(end + 2)
            if (!data) continue
            const event: RunEvent = JSON.parse(data)
            failures = 0
            after = event.seq
            yield event
            // Halley closes the stream once it has told everything.
            over ||= event.kind === 'run.state' && FINISHED.includes(event.body.to as RunState)
          }
        }
      } catch (error) {
        if (over) return
        if (error instanceof ApiError && error.status < 500) throw error
        if (++failures > 15) throw error
      }
      if (!over) await new Promise(done => setTimeout(done, Math.min(5_000, 500 * 2 ** failures)))
    }
  }

  async #pass() {
    return (this.#token ??= (await this.#send<{ token: string }>('/v1/sessions', {})).token)
  }

  async #get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const answer = await fetch(this.base + path, signal ? { signal } : undefined)
    if (!answer.ok) throw await problem(answer)
    return answer.json() as Promise<T>
  }
  async #send<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    const answer = await fetch(this.base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    if (!answer.ok) throw await problem(answer)
    return answer.json() as Promise<T>
  }
}

/**
 * Checks that a message really came from Halley and is not an old one sent again. `publicKey` is `evidenceKey` in
 * config/testnet/manifest.json. A message can still arrive twice, so remember the numbers you have handled.
 */
export async function readAlert(
  headers: Record<string, string | string[] | undefined>,
  body: string,
  publicKey: string,
  maxAgeSeconds = 300,
): Promise<{ id: string; message: AlertMessage }> {
  const [id, at, signature] = ['halley-id', 'halley-time', 'halley-signature'].map(name => String(headers[name] ?? ''))
  if (!/^\d+$/.test(at!) || Math.abs(Date.now() / 1_000 - Number(at)) > maxAgeSeconds)
    throw new Error('that message is too old, or its time is wrong')
  const bytes = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('spki', bytes(publicKey), 'Ed25519', false, ['verify'])
  if (!(await crypto.subtle.verify('Ed25519', key, bytes(signature!), new TextEncoder().encode(`halley-alert.${id}.${at}.${body}`))))
    throw new Error('that message was not signed by Halley')
  return { id: id!, message: JSON.parse(body) as AlertMessage }
}

async function problem(answer: Response) {
  const body = (await answer.json().catch(() => ({}))) as { code?: string; message?: string }
  return new ApiError(answer.status, body.code ?? 'UNKNOWN', body.message ?? `the server answered ${answer.status}`)
}
