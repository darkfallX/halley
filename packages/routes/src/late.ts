import type { Keypair } from '@stellar/stellar-sdk'
import type { RunEvent, Store } from '@orbit/db'
import { lapResult } from '@orbit/domain'
import { type Chain, TESTNET, address, call, i128, symbol, u64 } from '@orbit/stellar'
import {
  type LapReport,
  type LegResult,
  accept,
  blame,
  holdings,
  homeLeg,
  lapAccount,
  letGo,
  orderFor,
  outLeg,
  settleLeft,
  settledBy,
} from './lap.ts'
import type { Manifest } from './manifest.ts'
import { untilInTime } from './reasons.ts'
import type { FeedKeeper } from './upkeep.ts'

type Options = {
  chain: Chain
  store: Store
  manifest: Manifest
  feeds: FeedKeeper
  /** What the keys of our lap accounts are made from. */
  master: Keypair
  id: string
}
/** `report` is there when this closed the lap. A lap that had already ended with a signed receipt keeps that one. */
export type Homecoming = { id: string; home: boolean; why: string; report?: LapReport }
type Receipt = { route: string; debit: bigint; credit: bigint; floor_out: bigint; ledger: number }

const LATE = 'home late'
const SECONDS_PER_LEDGER = 5

/**
 * Finishes a lap whose dollar was left on its way: settles what the lap had sent, then trades what it holds home through the guard, and
 * says so. If it cannot come home now, that is written down with the reason, and can be tried again.
 */
export async function bringHome(o: Options): Promise<Homecoming> {
  try {
    return await fetchHome(o)
  } catch (error) {
    const why = blame(error, { guard: o.manifest.guard, venue: o.manifest.pools.C }).reason
    const last = (await o.store.events(o.id)).findLast(e => e.kind === 'lap.away')
    if (last?.body.reason !== why) await o.store.note(o.id, 'lap.away', { reason: why })
    return { id: o.id, home: false, why }
  }
}

async function fetchHome(o: Options): Promise<Homecoming> {
  const { chain, store, manifest: m, id } = o
  await settleAll(o)
  const [run, story] = [(await store.run(id))!, await store.events(id)]
  const account = accountIn(story, o.master)
  if (await store.held('R01')) throw new Error('laps are on hold until a person has looked')

  const landed = story.filter(e => e.kind === 'step.state' && e.body.to === 'CONFIRMED')
  const hashOf = (...names: string[]) => landed.find(e => names.includes(run.steps[Number(e.body.step)]!.name))?.body.hash as string
  const [left, back] = [hashOf('out'), hashOf('home', LATE)]
  const out = left ? await legOf(chain, 'out', left) : null
  const last = await lastReceipt(chain, m, account.publicKey())
  // The guard's own receipts are the judge of where the dollar is. If they know more than we do, our records are not whole.
  if ((last?.route === 'OUT') !== (!!out && !back)) throw new Error('Stellar shows a trade that we have no record of')

  const home = back ? await legOf(chain, 'home', back) : out ? await tradeHome(o, account, BigInt(out.received)) : null
  const seconds = out && home ? (home.ledger - out.ledger) * SECONDS_PER_LEDGER : 0
  const why = !out
    ? 'It had not left yet, so nothing was lost'
    : `The dollar came home all the same, about ${inWords(seconds)} after it left`
  // For whoever follows this lap. The receipt it may already have was signed before this.
  const late = { hash: home?.hash ?? null, received: home?.received ?? null, seconds }
  if (run.state !== 'RECOVERY_REQUIRED') {
    await store.note(id, 'lap.home', { ...late, why })
    return { id, home: true, why }
  }

  const { ODEUR } = await holdings(chain, m, account.publicKey())
  if (ODEUR !== 0n) throw new Error('its account holds more than its receipts say')
  const [atoms, legs] = [BigInt(run.params.atoms!), [out, home].filter(l => l !== null)]
  const returned = home ? BigInt(home.received) : atoms
  const { principalDelta, returnBps } = lapResult(atoms, returned)
  const dropped = story.findLast(e => e.body.to === 'RECOVERY_REQUIRED')?.body.reason ?? 'our server stopped during this lap'
  const brokeAt = !out ? 'out' : hashOf('home') ? 'refusal' : 'home'
  const { venue, venueName } = brokeAt === 'home' ? homeLeg(m, 0) : outLeg(m, 0)
  const report: LapReport = {
    runId: id,
    owner: account.publicKey(),
    state: out ? 'PARTIAL' : 'FAILED',
    startedLedger: Number(planned(story)!.ledger),
    legs,
    refusal: null,
    stoppedAt: { step: brokeAt, venue, venueName, fault: 'ours', code: null, reason: `${dropped as string}. ${why}` },
    accounting: {
      deployed: atoms.toString(),
      returned: returned.toString(),
      principalDelta: principalDelta.toString(),
      returnBps: returnBps.toString(),
      leftOver: '0',
      networkFees: legs.reduce((sum, l) => sum + BigInt(l.networkFee), 0n).toString(),
    },
    ...(home && { homeAfter: { seconds } }),
  }
  await store.moveRun(id, 'RECONCILING')
  await store.moveRun(id, report.state, { returned: report.accounting.returned, stoppedAt: report.stoppedAt, late })
  return { id, home: true, why, report }
}

/** Asks once what became of anything this lap sent. A lap can end without knowing, while our server goes on. */
async function settleAll({ store, chain, id }: Options) {
  for (const left of (await store.openAttempts(TESTNET.name)).filter(a => a.run_id === id))
    await settleLeft(store, chain, left, () => false).catch(cause => {
      throw new Error('we still do not know whether its last payment landed', { cause })
    })
}

const planned = (story: RunEvent[]) => story.find(e => e.body.label)?.body
function accountIn(story: RunEvent[], master: Keypair): Keypair {
  const saved = planned(story)
  const account = lapAccount(master, String(saved?.label))
  if (account.publicKey() !== saved?.account) throw new Error('its account was not made from the key we have now')
  return account
}

async function lastReceipt(chain: Chain, m: Manifest, owner: string): Promise<Receipt | null> {
  const nonce = (await chain.read(m.guard, 'next_nonce', address(owner))) as bigint
  return nonce ? ((await chain.read(m.guard, 'receipt', address(owner), u64(nonce - 1n))) as Receipt | null) : null
}

/** One leg as Stellar remembers it, because what we saw ourselves may be gone. */
async function legOf(chain: Chain, name: string, hash: string): Promise<LegResult> {
  const found = await chain.settle(hash, 0)
  if (found.status !== 'success') throw new Error(`${hash} did not go through after all`)
  return legFrom(name, found)
}
function legFrom(name: string, { hash, ledger, value, feePaid }: { hash: string; ledger: number; value: unknown; feePaid: bigint }) {
  const { debit, credit, floor_out } = value as Receipt
  return { name, hash, ledger, paid: `${debit}`, received: `${credit}`, floor: `${floor_out}`, networkFee: `${feePaid}` }
}

/** The trip home that never happened. Nothing is written down before the guard has allowed it, so a "no" leaves no half a step. */
async function tradeHome(o: Options, account: Keypair, amount: bigint): Promise<LegResult> {
  const { chain, store, manifest: m, feeds, id } = o
  const owner = account.publicKey()
  const held = await holdings(chain, m, owner)
  if (held.ODEUR !== amount) throw new Error('its account does not hold what the last receipt says')
  const ready = await untilInTime(m.guard, async first => {
    await feeds.fresh(!first)
    const [[revision], quote, nonce, ledger] = (await Promise.all([
      chain.read(m.policy, 'active_policy', symbol('HOME')),
      chain.read(m.pools.C, 'quote', address(m.assets.ODEUR), i128(amount)),
      chain.read(m.guard, 'next_nonce', address(owner)),
      chain.ledger(),
    ])) as [[number], bigint, bigint, number]
    const leg = homeLeg(m, revision)
    const order = orderFor(leg, owner, { amount, minOut: accept(quote), nonce, ledger })
    return { leg, quote, draft: await chain.simulate(owner, call(m.guard, 'execute_exact_in', order)) }
  })
  // Refused while anything this lap sent may still land, so there are never two trades on their way.
  const seq = await store.addStep(id, LATE)
  await store.moveStep(id, seq, 'OBSERVED', { venue: ready.leg.venueName, amount: `${amount}` })
  await store.moveStep(id, seq, 'QUOTED', { quote: `${ready.quote}` })
  for (const to of ['SIMULATED', 'POLICY_CHECKED'] as const) await store.moveStep(id, seq, to)
  try {
    const home = legFrom('home', await settledBy({ chain, store, account, id }, seq, ready.draft))
    const now = await holdings(chain, m, owner)
    if (now.ODEUR !== 0n || now.ODUSD - held.ODUSD !== BigInt(home.received) || home.paid !== `${amount}`) {
      const why = 'the balances after a late trip home do not match its receipt'
      await store.hold('R01', id, why)
      throw new Error(why)
    }
    await store.moveStep(id, seq, 'RECONCILED', { venue: ready.leg.venueName, paid: home.paid, received: home.received })
    return home
  } finally {
    await letGo(store, id)
  }
}

const inWords = (seconds: number) =>
  seconds < 90 ? `${seconds} seconds` : seconds < 5_400 ? `${Math.round(seconds / 60)} minutes` : `${Math.round(seconds / 3_600)} hours`
