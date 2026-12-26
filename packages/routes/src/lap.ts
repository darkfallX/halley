import { createHmac } from 'node:crypto'
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk'
import type { Store } from '@orbit/db'
import { BPS, formatUnits, lapResult, mulDivCeil } from '@orbit/domain'
import { type Chain, type Outcome, Refused, type Signed, TESTNET, address, call, i128, intent, symbol } from '@orbit/stellar'
import { type Finding, type Scene, whatBroke } from './finder.ts'
import type { Manifest } from './manifest.ts'
import type { FeedKeeper } from './upkeep.ts'
import { guardSaid, unlessTooLate, untilInTime } from './reasons.ts'

export const R01_STEPS = ['out', 'home', 'refusal']
/** This much through the shallow pool must always be refused, because it would lose too much. Another reason proves nothing. */
const TOO_MUCH = 100_000_000_000n
export const WOULD_LOSE_TOO_MUCH = 14

export type Leg = { name: string; route: string; venue: string; venueName: string; tokenIn: string; tokenOut: string; revision: number }
export type LegResult = { name: string; hash: string; ledger: number; paid: string; received: string; floor: string; networkFee: string }
/**
 * Where a lap ended early. `route` means the exchange or the guard said no.
 * `ours` means our own connection or worker failed, which says nothing about the exchange.
 */
export function blame(error: unknown, at: { guard: string; venue: string }): Pick<Stop, 'fault' | 'code' | 'reason'> {
  const said = guardSaid(error, at.guard)
  const theirs = error instanceof Refused && (said ? !said.tooLate : !error.by || error.by === at.venue)
  return {
    fault: theirs ? 'route' : 'ours',
    code: (error instanceof Refused && error.code) || null,
    reason: said?.why ?? String((error as Error).message).slice(0, 300),
  }
}

export type Stop = {
  step: string
  venue: string
  venueName: string
  fault: 'route' | 'ours'
  code: number | null
  reason: string
  /** The place that broke, and how, when a contract said no. Its `place` is null when we could not tell. Older receipts lack it. */
  found?: Pick<Finding, 'place' | 'fault' | 'short' | 'says'>
}
export type LapReport = {
  runId: string
  owner: string
  state: 'COMPLETED' | 'PARTIAL' | 'FAILED'
  startedLedger: number
  legs: LegResult[]
  refusal: { hash: string; ledger: number; code: number; amount: string; networkFee: string; words?: string } | null
  stoppedAt: Stop | null
  accounting: { deployed: string; returned: string; principalDelta: string; returnBps: string; leftOver: string; networkFees: string }
  /** Only when our server stopped during the lap, and the dollar got home all the same: how long after it left. */
  homeAfter?: { seconds: number }
}

export const outLeg = (m: Manifest, revision: number): Leg => ({
  name: 'out',
  route: 'OUT',
  venue: m.pools.A,
  venueName: 'Pool A',
  tokenIn: m.assets.ODUSD,
  tokenOut: m.assets.ODEUR,
  revision,
})
export const homeLeg = (m: Manifest, revision: number): Leg => ({
  name: 'home',
  route: 'HOME',
  venue: m.pools.C,
  venueName: 'Pool C',
  tokenIn: m.assets.ODEUR,
  tokenOut: m.assets.ODUSD,
  revision,
})
/** What the owner asks our guard for. It is good for about a minute and a half. */
export const orderFor = (leg: Leg, owner: string, o: { amount: bigint; minOut: bigint; nonce: bigint; ledger: number }) =>
  intent({
    owner,
    recipient: owner,
    route: leg.route,
    revision: leg.revision,
    venue: leg.venue,
    token_in: leg.tokenIn,
    token_out: leg.tokenOut,
    amount_in: o.amount,
    min_out: o.minOut,
    nonce: o.nonce,
    expires_ledger: o.ledger + 20,
  })
/** People accept half a percent less than promised. So does the dollar. */
export const accept = (quote: bigint) => mulDivCeil(quote, BPS - 50n, BPS)

/**
 * The account of one lap. Its key is made from our own key and a label, so it is written down nowhere, and a server that starts
 * again can still sign for a dollar that was away.
 */
export const lapAccount = (master: Keypair, label: string) =>
  Keypair.fromRawEd25519Seed(createHmac('sha256', master.rawSecretKey()).update(`lap/${label}`).digest())

/** A new test account that can hold both lab tokens. No wallet, no visitor key, nothing of value. */
export async function openAccount(chain: Chain, m: Manifest, sponsor: Keypair, atoms: bigint, account = Keypair.random()) {
  await chain.fund(account.publicKey())
  const [usd, eur] = [new Asset('ODUSD', m.issuer), new Asset('ODEUR', m.issuer)]
  await chain.sendClassic(
    [account, sponsor],
    [
      Operation.changeTrust({ asset: usd }),
      Operation.changeTrust({ asset: eur }),
      Operation.payment({ source: sponsor.publicKey(), destination: account.publicKey(), asset: usd, amount: formatUnits(atoms, 7) }),
    ],
  )
  return account
}

/** R01, for a run that has already been claimed: out through one pool, home through another, then one trade that must be refused. */
export async function runLap(o: {
  chain: Chain
  store: Store
  manifest: Manifest
  feeds: FeedKeeper
  account: Keypair
  id: string
  atoms: bigint
  /** What the key of this account was made from. See `lapAccount`. */
  label?: string
}): Promise<LapReport> {
  const { chain, store, manifest: m, id, atoms } = o
  const owner = o.account.publicKey()
  const revision = async (route: string) => ((await chain.read(m.policy, 'active_policy', symbol(route))) as [number, unknown])[0]
  const [start, startedLedger, outRevision, homeRevision] = await Promise.all([
    holdings(chain, m, owner),
    chain.ledger(),
    revision('OUT'),
    revision('HOME'),
    o.feeds.fresh(),
  ])
  if (start.ODUSD < atoms || start.ODEUR !== 0n) {
    await store.moveRun(id, 'BLOCKED', { reason: 'INSUFFICIENT_BALANCE' })
    throw new Error('the account is not ready for this lap')
  }
  // Written down before any money moves. Without it, nobody could sign for this dollar once this program has stopped.
  await store.moveRun(id, 'PLANNED', o.label ? { account: owner, label: o.label, ledger: startedLedger } : {})
  for (const state of ['READY', 'RUNNING'] as const) await store.moveRun(id, state)

  const [out, home] = [outLeg(m, outRevision), homeLeg(m, homeRevision)]
  const legs: LegResult[] = []
  let refusal: LapReport['refusal'] = null
  let stoppedAt: Stop | null = null
  /** False once a step was sent and we did not see what it left behind. Then a difference proves nothing. */
  let sure = true
  let held = start
  let carrying = atoms
  const coins = { [m.assets.ODUSD]: 'dollar', [m.assets.ODEUR]: 'euro' }
  const sceneOf = (leg: Leg, amount: bigint): Scene => ({
    guard: m.guard,
    policy: m.policy,
    route: leg.route,
    owner,
    pool: { name: leg.venueName, id: leg.venue },
    pays: { name: coins[leg.tokenIn]!, id: leg.tokenIn },
    gets: { name: coins[leg.tokenOut]!, id: leg.tokenOut },
    amount,
    pools: [out, home].map(l => ({ name: l.venueName, id: l.venue })),
    prices: m.feeds.map((id, i) => ({ name: `Price ${i + 1}`, id })),
  })

  /** Money moved in a way that we cannot explain. No other lap may leave until a person has looked. */
  const holdRoute = async (why: string): Promise<never> => {
    await store.hold('R01', id, why)
    throw new Error(why)
  }

  const quoteStep = async (seq: number, leg: Leg, amount: bigint, first: boolean) => {
    await o.feeds.fresh(!first)
    await store.moveStep(id, seq, 'OBSERVED', {
      venue: leg.venueName,
      amount: amount.toString(),
      ODUSD: held.ODUSD.toString(),
      ODEUR: held.ODEUR.toString(),
    })
    const [quote, nonce, ledger] = (await Promise.all([
      chain.read(leg.venue, 'quote', address(leg.tokenIn), i128(amount)),
      chain.read(m.guard, 'next_nonce', address(owner)),
      chain.ledger(),
    ])) as [bigint, bigint, number]
    await store.moveStep(id, seq, 'QUOTED', { quote: quote.toString() })
    const order = (minOut: bigint) => orderFor(leg, owner, { amount, minOut, nonce, ledger })
    return { quote, order }
  }

  const trade = async (seq: number, leg: Leg) => {
    const [draft, checks] = await untilInTime(m.guard, async first => {
      const { quote, order } = await quoteStep(seq, leg, carrying, first)
      const wanted = order(accept(quote))
      return Promise.all([
        chain.simulate(owner, call(m.guard, 'execute_exact_in', wanted)),
        chain.read(m.guard, 'preview', wanted) as Promise<{ floor_out: bigint }>,
      ])
    })
    await store.moveStep(id, seq, 'SIMULATED')
    await store.moveStep(id, seq, 'POLICY_CHECKED', { floor: checks.floor_out.toString() })
    const settled = await settledBy(o, seq, draft)
    const receipt = settled.value as { debit: bigint; credit: bigint }
    // It happened, so it is in our report whatever comes after, also when we cannot look at the balances.
    legs.push({
      name: leg.name,
      hash: settled.hash,
      ledger: settled.ledger,
      paid: `${receipt.debit}`,
      received: `${receipt.credit}`,
      floor: checks.floor_out.toString(),
      networkFee: settled.feePaid.toString(),
    })
    const now = await holdings(chain, m, owner)
    const [usd, eur] = [now.ODUSD - held.ODUSD, now.ODEUR - held.ODEUR]
    const [paid, received] = leg === out ? [-usd, eur] : [-eur, usd]
    if (paid !== carrying || paid !== receipt.debit || received !== receipt.credit)
      await holdRoute(`the balances after "${leg.name}" do not match its receipt`)
    held = now
    carrying = received
    await store.moveStep(id, seq, 'RECONCILED', { venue: leg.venueName, paid: paid.toString(), received: received.toString() })
  }

  const refuse = async (seq: number) => {
    const draft = await untilInTime(m.guard, async first => {
      const { order } = await quoteStep(seq, out, TOO_MUCH, first)
      const wanted = order(0n)
      const draft = await chain.simulate(owner, call(m.guard, 'check_and_record', wanted))
      // Any "no" would be written down. Asked like this, one that only came too late is an error, and is asked for again.
      await unlessTooLate(m.guard, chain.read(m.guard, 'preview', wanted))
      return draft
    })
    await store.moveStep(id, seq, 'SIMULATED')
    await store.moveStep(id, seq, 'POLICY_CHECKED', { expected: 'refusal' })
    const settled = await settledBy(o, seq, draft)
    const [answer, code] = settled.value as [string, number]
    const now = await holdings(chain, m, owner)
    if (now.ODUSD !== held.ODUSD || now.ODEUR !== held.ODEUR) await holdRoute('money moved in a trade that was meant to be refused')
    if (answer !== 'Refused') throw new Refused('an unsafe trade was not refused')
    if (code !== WOULD_LOSE_TOO_MUCH) throw new Refused('refused for another reason', code, m.guard)
    refusal = {
      hash: settled.hash,
      ledger: settled.ledger,
      code,
      amount: TOO_MUCH.toString(),
      networkFee: settled.feePaid.toString(),
      ...(settled.words && { words: settled.words }),
    }
    await store.moveStep(id, seq, 'RECONCILED', { refusedWith: code })
  }

  const plan: [Leg, (seq: number) => Promise<void>][] = [
    [out, seq => trade(seq, out)],
    [home, seq => trade(seq, home)],
    [out, refuse],
  ]
  for (const [seq, [leg, act]] of plan.entries()) {
    try {
      await act(seq)
    } catch (error) {
      stoppedAt = {
        step: R01_STEPS[seq]!,
        venue: leg.venue,
        venueName: leg.venueName,
        ...(await lookInto(chain, error, sceneOf(leg, act === refuse ? TOO_MUCH : carrying))),
      }
      const now = (await store.run(id))!.steps[seq]!.state
      if (['PENDING', 'OBSERVED', 'QUOTED', 'SIMULATED'].includes(now)) await store.moveStep(id, seq, 'REJECTED_PREFLIGHT', { stoppedAt })
      else sure = false
      break
    }
  }

  await store.moveRun(id, 'RECONCILING')
  const end = await holdings(chain, m, owner)
  if (sure && (end.ODUSD !== held.ODUSD || end.ODEUR !== held.ODEUR)) {
    const reason = 'the balances at the end do not match the last receipt'
    await store.hold('R01', id, reason)
    // Every step worked, and still we cannot say that all of it is home.
    stoppedAt ??= { step: R01_STEPS.at(-1)!, venue: out.venue, venueName: out.venueName, fault: 'ours', code: null, reason }
  }
  const returned = end.ODUSD - (start.ODUSD - atoms)
  const state = !stoppedAt && end.ODEUR === 0n ? 'COMPLETED' : legs.length ? 'PARTIAL' : 'FAILED'
  const { principalDelta, returnBps } = lapResult(atoms, returned)
  const report: LapReport = {
    runId: id,
    owner,
    state,
    startedLedger,
    legs,
    refusal,
    stoppedAt,
    accounting: {
      deployed: atoms.toString(),
      returned: returned.toString(),
      principalDelta: principalDelta.toString(),
      returnBps: returnBps.toString(),
      leftOver: end.ODEUR.toString(),
      networkFees: [...legs, ...(refusal ? [refusal as { networkFee: string }] : [])]
        .reduce((sum, t) => sum + BigInt(t.networkFee), 0n)
        .toString(),
    },
  }
  await store.moveRun(id, state, { returned: report.accounting.returned, stoppedAt })
  await letGo(store, id)
  return report
}

/** Who is to blame, and which place it was if a contract said no. Not when we were only late: that says nothing about any place. */
async function lookInto(chain: Chain, error: unknown, at: Scene): Promise<Pick<Stop, 'fault' | 'code' | 'reason' | 'found'>> {
  const why = blame(error, { guard: at.guard, venue: at.pool.id })
  if (!(error instanceof Refused) || error.code === undefined || guardSaid(error, at.guard)?.tooLate) return why
  const { read: _, ...found } = await whatBroke(chain, error, at)
  // A coin's "no" looks like a mistake of ours, until we see that its issuer froze somebody.
  return { ...why, ...(found.place && { fault: 'route' }), found }
}

/** Gives the account back at once, so that the next lap can use it. Unless something this run sent may still land. */
export async function letGo(store: Store, id: string) {
  if (!(await store.run(id))?.steps.some(s => s.state === 'SUBMITTED' || s.state === 'UNKNOWN_SUBMISSION')) await store.release(id)
}

/** Finds out what became of a payment whose hash was saved, and writes that down. Until Stellar says so, it is not known. */
export async function settleLeft(
  store: Store,
  chain: Chain,
  a: Awaited<ReturnType<Store['openAttempts']>>[number],
  keepAsking?: () => boolean,
): Promise<Recovered> {
  const outcome = await askUntilKnown(chain, { hash: a.tx_hash, validUntil: Number(a.valid_until) }, keepAsking)
  await store.settleAttempt(a.run_id, a.seq, a.tx_hash, outcome.status, 'ledger' in outcome ? outcome.ledger : undefined)
  return { run: a.run_id, step: a.seq, hash: a.tx_hash, outcome: outcome.status }
}

type Recovered = { run: string; step: number; hash: string; outcome: Outcome['status'] }

/**
 * Finishes what a stopped worker left behind, by asking the network. It never sends anything.
 * Laps that had not moved money are marked blocked. The rest are kept for a person to look at.
 *
 * What was left is written down before this returns, so new work may begin at once. A payment that may still land can
 * take over a minute to settle, and `finished` waits for all of them. `keepAsking` says how long to put up with silence.
 */
export async function beginRecovery(store: Store, chain: Chain, keepAsking?: () => boolean): Promise<{ finished: Promise<Recovered[]> }> {
  const [open, interrupted] = [await store.openAttempts(TESTNET.name), await store.interruptedRuns()]
  const settled = open.map(a => settleLeft(store, chain, a, keepAsking))
  const close = async ({ id, route }: (typeof interrupted)[number]) => {
    await Promise.all(settled.filter((_, i) => open[i]!.run_id === id))
    // A Full Orbit is not dropped: its worker reads what its legs did, and goes on.
    if (route !== 'R10') await abandon(store, id, 'our worker stopped during this lap')
  }
  return { finished: Promise.all([Promise.all(settled), ...interrupted.map(close)]).then(([found]) => found) }
}
export const recover = async (store: Store, chain: Chain) => (await beginRecovery(store, chain)).finished

/** Closes a lap we can no longer drive, without claiming anything about the exchange. */
export async function abandon(store: Store, id: string, reason: string) {
  const state = (await store.run(id))?.state
  await letGo(store, id)
  if (state === 'VALIDATING' || state === 'PLANNED' || state === 'READY') return store.moveRun(id, 'BLOCKED', { reason })
  if (state === 'RUNNING') await store.moveRun(id, 'RECONCILING', { reason })
  if (state === 'RUNNING' || state === 'RECONCILING') await store.moveRun(id, 'RECOVERY_REQUIRED', { reason })
}

/**
 * The one way any route sends: take the account's turn, sign, save the hash, send, then wait for a definite answer.
 * `mayFail` is for steps meant to fail on the network. The failure is then the answer, not an error.
 */
export async function transact(
  o: {
    chain: Chain
    store: Store
    account: Keypair
    id: string
    signers?: Keypair[]
    mayFail?: boolean
    saved?: (hash: string) => Promise<void>
  },
  seq: number,
  draft: Parameters<Chain['sign']>[0],
) {
  const { chain, store, account, id } = o
  const generation = await store.lease(account.publicKey(), id, 120)
  if (generation === null) throw new Error('another worker is using this account')
  await store.moveStep(id, seq, 'RESERVED')
  const signed = chain.sign(draft, ...new Set([account, ...(o.signers ?? [])]))
  await store.moveStep(id, seq, 'AUTHORIZED')
  await store.recordAttempt(id, seq, {
    network: TESTNET.name,
    hash: signed.hash,
    source: account.publicKey(),
    generation,
    validUntil: signed.validUntil,
  })
  await o.saved?.(signed.hash)
  let outcome
  try {
    outcome = await chain.submit(signed)
  } catch (error) {
    // It may still have landed. Keep asking about this one, and never send another in its place.
    await store.moveStep(id, seq, 'UNKNOWN_SUBMISSION', { reason: String(error).slice(0, 300) })
    outcome = await askUntilKnown(chain, signed)
  }
  await store.settleAttempt(id, seq, signed.hash, outcome.status, 'ledger' in outcome ? outcome.ledger : undefined)
  if (outcome.status === 'expired') throw new Error(`transaction ${signed.hash} was never picked up`)
  if (outcome.status === 'failed' && !o.mayFail) throw await chain.whyUndone(signed.hash)
  return outcome
}

export async function settledBy(...ask: Parameters<typeof transact>) {
  const outcome = await transact(...ask)
  if (outcome.status !== 'success') throw new Error(`transaction ${outcome.hash} failed`)
  return outcome
}

async function askUntilKnown(chain: Chain, signed: Pick<Signed, 'hash' | 'validUntil'>, keepAsking?: () => boolean): Promise<Outcome> {
  for (let tries = 1; ; tries++) {
    try {
      return await chain.settle(signed.hash, signed.validUntil)
    } catch (error) {
      if (keepAsking ? !keepAsking() : tries === 12) throw new Error(`still no answer for ${signed.hash}`, { cause: error })
      await new Promise(done => setTimeout(done, 10_000))
    }
  }
}

export async function holdings(chain: Chain, m: Manifest, owner: string) {
  const [ODUSD, ODEUR] = await Promise.all([chain.balance(m.assets.ODUSD, owner), chain.balance(m.assets.ODEUR, owner)])
  return { ODUSD, ODEUR }
}
