import { DEPTH_V1, type LabState, type Question, UNIT, labCandidates, labJudge, measure, rank } from '@orbit/market'
import type { CapacityCandidate, CapacityReport, PaperStop } from '@orbit/sdk'
import { type Chain, Refused, address, i128, intent, symbol } from '@orbit/stellar'
import type { Manifest } from './manifest.ts'

type Policy = { max_amount_in: bigint; max_loss_bps: number }
const NO_PRICES = 12

type Live = { chain: Chain; manifest: Manifest }
type Leg = 'ODUSD' | 'ODEUR'
type Known = { state: LabState; revisions: Record<Leg, number>; nonce: bigint; ledger: number }
const ROUTE = { ODUSD: 'OUT', ODEUR: 'HOME' } as const
const POOLS = { ODUSD: ['A', 'B'], ODEUR: ['C'] } as const

/** What our own pools can carry. With no chain, it uses the fixed test case and needs no network at all. */
export async function labCapacity(
  from: string,
  to: string,
  question: Question = {},
  o: { live?: Live; maxLossBps?: number | undefined } = {},
  triesLeft = 2,
): Promise<CapacityReport> {
  const began = Date.now()
  // A round trip trades both coins. A single trade only depends on the coin it starts with.
  const legs: Leg[] = from === to ? ['ODUSD', 'ODEUR'] : [from as Leg]
  if (!labCandidates(DEPTH_V1, from, to).length) throw new RangeError(`cannot go from ${from} to ${to}`)
  const known = o.live ? await liveState(o.live, legs) : null
  const state = { ...(known?.state ?? DEPTH_V1) }
  if (o.maxLossBps !== undefined) state.stopLossBps = Math.min(o.maxLossBps, state.stopLossBps)
  const measured = await Promise.all(labCandidates(state, from, to).map(w => measure(w, labJudge(state), question)))
  const problems: string[] = []
  if (o.live && known) {
    // A tighter limit is only ours. The guard knows its own, so comparing decisions would be unfair.
    await check(measured, o.live, known, o.maxLossBps === undefined, problems)
    const wrong = measured.filter(c => c.checks.some(k => !k.match))
    if (wrong.length) {
      const now = await reserves(o.live, legs)
      const moved = legs.flatMap(l => [...POOLS[l]]).filter(p => now[p].join() !== state.pools[p].join())
      // Somebody traded while we looked, so our facts are old. Look again before giving up on an exact answer.
      if (moved.length && triesLeft) return labCapacity(from, to, question, o, triesLeft - 1)
      for (const c of wrong) c.certainty = 'sampled'
      problems.push(
        moved.length
          ? `somebody traded in Pool ${moved.join(' and ')} while we looked, so these limits are not exact`
          : 'the contracts disagree with our maths although nothing changed. Do not trust these limits',
      )
    }
  }
  return {
    network: o.live ? 'testnet' : 'model',
    from,
    to,
    at: new Date(began).toISOString(),
    ledgers: o.live && known ? { from: known.ledger, to: await o.live.chain.ledger() } : null,
    limits: { stopLossBps: state.stopLossBps, tripLossBps: state.tripLossBps },
    question: {
      amount: question.amount?.toString() ?? null,
      receive: question.receive?.toString() ?? null,
      atLeast: question.atLeast?.toString() ?? null,
    },
    prices: {},
    ...rank(measured, question),
    problems,
  }
}

/** Only the pools this question depends on. The others keep the fixed amounts, and nothing reads them. */
async function reserves({ chain, manifest }: Live, legs: Leg[]): Promise<LabState['pools']> {
  const names = legs.flatMap(l => [...POOLS[l]])
  const held = await Promise.all(
    names.map(async p => [p, [...((await chain.read(manifest.pools[p], 'reserves')) as [bigint, bigint])]] as const),
  )
  return { ...DEPTH_V1.pools, ...Object.fromEntries(held) }
}

async function liveState(live: Live, legs: Leg[]): Promise<Known> {
  const { chain, manifest: m } = live
  const [ledger, nonce, rules, prices] = await Promise.all([
    chain.ledger(),
    chain.read(m.guard, 'next_nonce', address(m.issuer)) as Promise<bigint>,
    Promise.all(
      legs.map(async leg => {
        const [active, left] = (await Promise.all([
          chain.read(m.policy, 'active_policy', symbol(ROUTE[leg])),
          chain.read(m.policy, 'budget_left', symbol(ROUTE[leg])),
        ])) as [[number, Policy], bigint]
        return {
          leg,
          revision: active[0],
          lossBps: active[1].max_loss_bps,
          most: left < active[1].max_amount_in ? left : active[1].max_amount_in,
        }
      }),
    ),
    Promise.all(m.feeds.map(f => chain.read(f, 'latest') as Promise<{ price: bigint }>)),
  ])
  if (prices.some(p => p.price !== UNIT)) throw new Error('the lab price is not 1 to 1 right now, so its limits cannot be worked out')
  return {
    ledger,
    nonce,
    revisions: { ODUSD: 0, ODEUR: 0, ...Object.fromEntries(rules.map(r => [r.leg, r.revision])) },
    state: {
      ...DEPTH_V1,
      stopLossBps: Math.min(...rules.map(r => r.lossBps)),
      maxAmount: { ...DEPTH_V1.maxAmount, ...Object.fromEntries(rules.map(r => [r.leg, r.most])) },
      // Last, because these change most often.
      pools: await reserves(live, legs),
    },
  }
}

/** Compares our answers with the contracts' own: what the pool would pay, and what the guard would decide. */
async function check(
  candidates: CapacityCandidate[],
  { chain, manifest: m }: Live,
  { revisions, nonce, ledger }: Known,
  askGuard: boolean,
  problems: string[],
) {
  let asleep = false
  const one = async (stop: PaperStop) => {
    const leg = stop.from as Leg
    const venue = m.pools[stop.venue.slice(-1) as 'A']
    const amount = BigInt(stop.paid)
    const order = intent({
      owner: m.issuer,
      recipient: m.issuer,
      route: ROUTE[leg],
      revision: revisions[leg],
      venue,
      token_in: m.assets[leg],
      token_out: m.assets[stop.to as Leg],
      amount_in: amount,
      min_out: 0n,
      nonce,
      expires_ledger: ledger + 30,
    })
    type Said = { quoted: bigint | null; code: number }
    const said: Said | null = askGuard
      ? await chain.read(m.guard, 'preview', order).then(
          (ok): Said => ({ quoted: (ok as { quoted_out: bigint }).quoted_out, code: 0 }),
          (error): Said => {
            if (error instanceof Refused && error.code) return { quoted: null, code: error.code }
            throw error
          },
        )
      : null
    // When the guard accepts, it has already asked the pool.
    const quoted = String(said?.quoted ?? (await chain.read(venue, 'quote', address(m.assets[leg]), i128(amount))))
    const checks = [
      { what: `${stop.venue}'s own quote`, amount: stop.paid, ours: stop.received!, theirs: quoted, match: quoted === stop.received },
    ]
    if (said?.code === NO_PRICES) asleep = true
    else if (said) {
      const ours = stop.state === 'healthy' ? 'accept' : 'refuse'
      checks.push({
        what: "the guard's own decision",
        amount: stop.paid,
        ours,
        theirs: said.code ? `refuse (code ${said.code})` : 'accept',
        match: (said.code === 0) === (ours === 'accept'),
      })
    }
    return checks
  }
  await Promise.all(
    candidates.map(async c => {
      const amounts = [...new Set([c.largestPassing, c.firstFailing, c.asked?.amount].filter(a => a != null))]
      const stops = amounts.flatMap(amount => c.points.find(p => p.amount === amount)!.stops).filter(s => s.received !== null)
      c.checks.push(...(await Promise.all(stops.map(one))).flat())
    }),
  )
  if (asleep) problems.push('the guard was not asked everything, because the lab price feeds are asleep between laps')
}
