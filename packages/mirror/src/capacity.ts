import { type Candidate, NoAnswer, type Question, type StopPlan, measure, rank } from '@orbit/market'
import type { CapacityReport, Observation, Price } from '@orbit/sdk'
import { aquarius, aquariusPool, aquariusSides, judge, lapCandidates, placesFor, soroswap, type Prices } from './lap.ts'
import type { Look, ReadOnlyNetwork } from './network.ts'
import { COINS, plain } from './observe.ts'
import { type FairPrice, fairPrice } from './prices.ts'
import type { Coin } from './watch.ts'

export const isCoin = (text: string): text is Coin => (COINS as string[]).includes(text)

/** What our watch found out about prices in its newest look. */
export type Known = Pick<Observation, 'at' | 'prices'>
/** One look a minute, and the time it takes. An older one is not used for prices. */
const PRICES_MS = 90_000
const unplain = ({ usd, used, rejected }: Price): FairPrice => ({
  usd: usd === null ? null : BigInt(usd),
  used: used.map(u => ({ ...u, usd: BigInt(u.usd) })),
  rejected,
})
/** Fair prices for these coins, from the newest look if it has them all, or else asked for now. */
export async function pricesOf(look: Look, coins: Coin[], known: Known | null, now: number): Promise<Prices> {
  const age = known ? now - Date.parse(known.at) : Infinity
  if (known && age >= 0 && age <= PRICES_MS && coins.every(c => known.prices[c]?.usd))
    return Object.fromEntries(coins.map(c => [c, unplain(known.prices[c]!)])) as Prices
  return Object.fromEntries(await Promise.all(coins.map(async c => [c, await fairPrice(look, c, Math.floor(now / 1_000))]))) as Prices
}

/** Soroswap's formula, from its own source, using what the pool holds right now. One question gives every amount. */
async function soroswapFormula(look: Look, from: Coin, to: Coin): Promise<StopPlan> {
  await look.trust('soroswapRouter', 'soroswapPool')
  const { contracts, assets } = look.network.watch
  const pool = contracts.soroswapPool.id
  const [held, first] = (await Promise.all([look.read(pool, 'get_reserves'), look.read(pool, 'token_0')])) as [[bigint, bigint], string]
  if (first !== assets[from].contract && first !== assets[to].contract) throw new NoAnswer('the pool holds other coins')
  const [x, y] = first === assets[from].contract ? held : [held[1], held[0]]
  const quote = (amount: bigint) => {
    const kept = amount - (amount * 3n + 999n) / 1000n
    return { received: (kept * y) / (x + kept), via: [] }
  }
  return { ...soroswap(look, from, to), basis: 'calculated', quote }
}

/** The same formula with a fee of its own. It gave the pool's own answer to the last digit at 28 of 28 amounts, from 1 unit up. */
async function aquariusFormula(look: Look, from: Coin, to: Coin): Promise<StopPlan> {
  const [into, out] = await aquariusSides(look, from, to)
  const pool = look.network.watch.contracts[aquariusPool(from, to)!.name].id
  const [held, fee] = (await Promise.all([look.read(pool, 'get_reserves'), look.read(pool, 'get_fee_fraction')])) as [bigint[], number]
  const quote = (amount: bigint) => {
    const kept = amount - (amount * BigInt(fee) + 9_999n) / 10_000n
    return { received: (kept * held[out]!) / (held[into]! + kept), via: [] }
  }
  return { ...aquarius(look, from, to), basis: 'calculated', quote }
}

const FORMULAS: Record<string, { name: string; formula: typeof soroswapFormula }> = {
  soroswap: { name: 'Soroswap', formula: soroswapFormula },
  aquarius: { name: 'Aquarius', formula: aquariusFormula },
}

/** How much real money could go this way right now. It only asks questions, and checks no account. */
export async function capacity(
  network: ReadOnlyNetwork,
  from: string,
  to: string,
  question: Question = {},
  maxLossBps?: number,
  now = Date.now(),
  known: Known | null = null,
): Promise<CapacityReport> {
  if (!isCoin(from) || !isCoin(to) || (from === to && from !== 'USDC')) throw new RangeError(`cannot go from ${from} to ${to}`)
  const { watch } = network
  const { provider, skipped } = await network.provider(now)
  const look = network.look(provider)
  const problems = [...skipped]
  const prices = await pricesOf(look, COINS, known, now)
  // A visitor can ask for a tighter limit, never a looser one.
  const stopLossBps = Math.min(maxLossBps ?? watch.limits.stopLossBps, watch.limits.stopLossBps)
  const rules = judge(prices, { stopLossBps, lapLossBps: watch.limits.lapLossBps })

  const asked = from === to ? [] : placesFor(look, from, to)
  const ways: Candidate[] = from === to ? lapCandidates(look) : []
  for (const { id, plan, code } of asked) {
    const known = FORMULAS[id]
    // A pool that says no, or that we cannot read, still gets its line in the answer.
    const best = await look
      .checked(...code)
      .then(() => known?.formula(look, from, to))
      .catch((error: Error) => {
        if (error instanceof NoAnswer) problems.push(`${known!.name}: ${error.message}`)
        return { ...plan, quote: () => Promise.reject(error) }
      })
    ways.push({ id, name: plan.venue, stops: [best ?? plan], oneFormula: !!known })
  }
  const measured = await Promise.all(ways.map(w => measure(w, rules, question)))

  // Our formula has to agree with the pool itself, on both sides of the edge and at the amount asked about.
  for (const { id, plan } of asked) {
    const ours = measured.find(c => c.id === id)!
    const name = FORMULAS[id]?.name
    if (!name) continue
    const points = [...new Set([ours.largestPassing, ours.firstFailing, ours.asked?.amount])].flatMap(amount => {
      const mine = ours.points.find(p => p.amount === amount)?.stops[0]?.received
      return amount && mine ? [{ amount, mine }] : []
    })
    for (const { amount, mine } of points) {
      try {
        const theirs = (await plan.quote(BigInt(amount), new Set())).received.toString()
        ours.checks.push({ what: `${name}'s own quote`, amount, ours: mine, theirs, match: mine === theirs })
      } catch (error) {
        problems.push(`checking ${name}: ${(error as Error).message}`)
      }
    }
    if (ours.checks.length < points.length || ours.checks.some(c => !c.match)) {
      ours.certainty = 'sampled'
      problems.push(`${name} could not be checked against its own quote, or the pool changed while we looked, so its limit is not exact`)
    }
  }
  const end = await network.provider().catch(() => null)
  const ledgers = { from: Math.min(...look.ledgers), to: Math.max(...look.ledgers, end?.provider.ledger ?? 0) }
  if (ledgers.to - ledgers.from > watch.limits.ledgerSkew)
    problems.push(`the answers were collected over ${ledgers.to - ledgers.from} ledgers, so prices may have moved in between`)
  return {
    network: 'mainnet',
    from,
    to,
    at: new Date(now).toISOString(),
    ledgers,
    limits: { stopLossBps: rules.stopLossBps, tripLossBps: rules.tripLossBps },
    question: {
      amount: question.amount?.toString() ?? null,
      receive: question.receive?.toString() ?? null,
      atLeast: question.atLeast?.toString() ?? null,
    },
    prices: Object.fromEntries(COINS.map(c => [c, plain(prices[c])])),
    ...rank(measured, question),
    problems,
  }
}
