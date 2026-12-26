import { parseUnits } from '@orbit/domain'
import type { Observation, PaperLap, PaperState, Price } from '@orbit/sdk'
import { NoAnswer, trip } from '@orbit/market'
import { LAPS, type Prices, judge, lapCandidates } from './lap.ts'
import type { Look, ReadOnlyNetwork } from './network.ts'
import { type FairPrice, fairPrice } from './prices.ts'
import type { Coin } from './watch.ts'

export const COINS: Coin[] = ['USDC', 'EURC', 'XLM']

/** Looks at everything once. It always gives back a record, even when we could see nothing. */
export async function observe(
  network: ReadOnlyNetwork,
  routes: string[] = LAPS.map(r => r.id),
  now = Date.now(),
  laps = LAPS,
): Promise<Observation> {
  const { watch } = network
  const blank: Observation = {
    network: 'mainnet',
    kind: 'read-only',
    at: new Date(now).toISOString(),
    provider: null,
    skippedProviders: [],
    ledgers: null,
    prices: {},
    issuers: {},
    laps: [],
    changedCode: [],
    problems: [],
    inputs: [],
  }
  // When we see nothing, every way is still named, as one that we cannot tell.
  const unseen = (why: string): Observation => ({
    ...blank,
    laps: laps
      .filter(r => routes.includes(r.id))
      .flatMap(({ id, name }) =>
        watch.amounts.map(amount => ({
          route: id,
          name,
          amount: parseUnits(amount, 7).toString(),
          state: 'unknown' as const,
          returned: null,
          lossBps: null,
          stoppedAt: null,
          reason: 'no_answer' as const,
          why,
          stops: [],
        })),
      ),
    problems: [why],
  })
  let look: Look
  try {
    const { provider, skipped } = await network.provider(now)
    look = network.look(provider)
    Object.assign(blank, { provider: new URL(provider.url).host, skippedProviders: skipped })
  } catch (error) {
    const stopped = await network.stopped().catch(() => null)
    if (!stopped) return unseen((error as Error).message)
    return { ...unseen(`Stellar has closed no ledger since ${new Date(stopped.closedAt).toISOString().slice(11, 19)} UTC`), stopped }
  }
  const problems: string[] = []
  const noted = async <T>(what: string, work: Promise<T>, otherwise: T) =>
    work.catch(error => (problems.push(`${what}: ${(error as Error).message}`), otherwise))
  const contracts = Object.entries(watch.contracts)
  const issued = COINS.flatMap(coin => (watch.assets[coin].issuer ? [{ coin, issuer: watch.assets[coin].issuer }] : []))
  const [code, horizon, issuers, ...found] = await Promise.all([
    noted('contract code', look.codes(), { changed: [], missing: [] }),
    noted(
      'Horizon',
      look.get(`${watch.horizon}/`).then(r => r.json as { network_passphrase: string; history_latest_ledger: number }),
      null,
    ),
    Promise.all(
      issued.map(
        async i =>
          [
            i.coin,
            await noted(
              `${i.coin} issuer`,
              look.get(`${watch.horizon}/accounts/${i.issuer}`).then(r => powers(r.json)),
              null,
            ),
          ] as const,
      ),
    ),
    ...COINS.map(coin => fairPrice(look, coin, Math.floor(now / 1000))),
  ])
  const prices = Object.fromEntries(COINS.map((c, i) => [c, found[i]!])) as Prices
  if (horizon) {
    if (horizon.network_passphrase !== watch.passphrase) return unseen('Horizon is on a different network')
    look.ledgers.push(horizon.history_latest_ledger)
  }
  if (code.missing.length) problems.push(`contract code: none found for ${code.missing.join(', ')}`)
  const rules = judge(prices, watch.limits)
  const wanted = lapCandidates(look, laps)
    .filter(r => routes.includes(r.id))
    .flatMap(lap => watch.amounts.map(amount => ({ lap, amount: parseUnits(amount, 7) })))
  let trips: PaperLap[] = believable(
    await Promise.all(wanted.map(async w => ({ route: w.lap.id, name: w.lap.name, ...(await trip(w.lap.stops, w.amount, rules)) }))),
  )

  const ledgers = { from: Math.min(...look.ledgers), to: Math.max(...look.ledgers) }
  if (ledgers.to - ledgers.from > watch.limits.ledgerSkew) {
    // Answers from different moments cannot be added up into one trip.
    problems.push(`our answers are ${ledgers.to - ledgers.from} ledgers apart`)
    trips = trips.map(l => ({
      ...l,
      state: 'stale' satisfies PaperState,
      returned: null,
      lossBps: null,
      stoppedAt: null,
      reason: 'no_answer',
      why: 'our data did not line up',
    }))
  }
  return {
    ...blank,
    ledgers,
    prices: Object.fromEntries(COINS.map(c => [c, plain(prices[c])])),
    issuers: Object.fromEntries(issuers),
    laps: trips,
    changedCode: code.changed,
    archived: [...contracts.map(([name, c]) => [name, c.id]), ...COINS.map(c => [c, watch.assets[c].contract])]
      .filter(([, id]) => look.archived.has(id!))
      .map(([name]) => name!),
    problems,
    inputs: look.inputs,
  }
}

export const meaning = (state: PaperState): 'good' | 'bad' | 'unknown' =>
  state === 'healthy' || state === 'degraded' ? 'good' : state === 'unknown' || state === 'stale' ? 'unknown' : 'bad'

/** A look can go wrong and tell us nothing about any way. Then we are blind, however new it is. Seeing that Stellar stopped is no blindness. */
export const couldTell = (look: Observation) => !!look.stopped || look.laps.some(l => meaning(l.state) !== 'unknown')

/**
 * Nobody can lose more on the first ten dollars than on a hundred. So a "no" for ten, while a hundred get home in the
 * same look, is about the way we tried and not about the market. An offer that is too good can be real at any size.
 */
const believable = (trips: PaperLap[]): PaperLap[] =>
  trips.map(t =>
    meaning(t.state) === 'bad' &&
    t.reason !== 'too_good' &&
    trips.some(o => o.route === t.route && BigInt(o.amount) > BigInt(t.amount) && meaning(o.state) === 'good')
      ? {
          ...t,
          state: 'unknown',
          returned: null,
          lossBps: null,
          reason: 'no_answer',
          why: `${t.why}, but a larger amount gets home, so we cannot tell`,
        }
      : t,
  )

function powers(account: unknown) {
  const flags = (account as { flags?: Record<string, unknown> }).flags
  const [approve, freeze, clawback] = [flags?.auth_required, flags?.auth_revocable, flags?.auth_clawback_enabled]
  if (typeof approve !== 'boolean' || typeof freeze !== 'boolean' || typeof clawback !== 'boolean')
    throw new NoAnswer('Horizon did not say')
  return { mustApproveHolders: approve, canFreeze: freeze, canTakeBack: clawback }
}

export const plain = (p: FairPrice): Price => ({
  usd: p.usd?.toString() ?? null,
  used: p.used.map(u => ({ ...u, usd: u.usd.toString() })),
  rejected: p.rejected,
})

/**
 * Steadies the public answer: 2 bad looks in a row turn it bad, and 3 good ones turn it good.
 * A look that found nothing out counts as neither. Oldest first.
 */
export function confirm(states: PaperState[]): 'good' | 'bad' | 'unknown' {
  let answer: 'good' | 'bad' | 'unknown' = 'unknown'
  let [kind, streak]: [string, number] = ['', 0]
  for (const state of states) {
    const now = meaning(state)
    streak = now === kind ? streak + 1 : 1
    kind = now
    if (streak >= (now === 'bad' ? 2 : 3)) answer = now
  }
  return answer
}
