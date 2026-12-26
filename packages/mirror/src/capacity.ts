import { type Candidate, NoAnswer, type Question, type StopPlan, measure, rank } from '@orbit/market'
import type { CapacityReport } from '@orbit/sdk'
import { aquarius, aquariusPool, aquariusSides, judge, lapCandidates, soroswap, stellarDex, type Prices } from './lap.ts'
import type { Look, ReadOnlyNetwork } from './network.ts'
import { COINS, plain } from './observe.ts'
import { fairPrice } from './prices.ts'
import type { Coin } from './watch.ts'

const isCoin = (text: string): text is Coin => (COINS as string[]).includes(text)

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

/** How much real money could go this way right now. It only asks questions, and checks no account. */
export async function capacity(
  network: ReadOnlyNetwork,
  from: string,
  to: string,
  question: Question = {},
  maxLossBps?: number,
  now = Date.now(),
): Promise<CapacityReport> {
  if (!isCoin(from) || !isCoin(to) || (from === to && from !== 'USDC')) throw new RangeError(`cannot go from ${from} to ${to}`)
  const { watch } = network
  const { provider, skipped } = await network.provider(now)
  const look = network.look(provider)
  const problems = [...skipped]
  const prices = Object.fromEntries(
    await Promise.all(COINS.map(async c => [c, await fairPrice(look, c, Math.floor(now / 1000))])),
  ) as Prices
  // A visitor can ask for a tighter limit, never a looser one.
  const stopLossBps = Math.min(maxLossBps ?? watch.limits.stopLossBps, watch.limits.stopLossBps)
  const rules = judge(prices, { stopLossBps, lapLossBps: watch.limits.lapLossBps })

  const pools = [
    ...(from !== to && from !== 'XLM' && to !== 'XLM'
      ? [{ id: 'soroswap', name: 'Soroswap', own: soroswap(look, from, to), formula: soroswapFormula }]
      : []),
    ...(aquariusPool(from, to) ? [{ id: 'aquarius', name: 'Aquarius', own: aquarius(look, from, to), formula: aquariusFormula }] : []),
  ]
  let ways: Candidate[]
  if (from === to) ways = lapCandidates(look)
  else {
    ways = [{ id: 'dex', name: 'Stellar DEX', stops: [stellarDex(look, from, to)], oneFormula: false }]
    for (const pool of pools) {
      // A pool that says no, or that we cannot read, still gets its line in the answer.
      const plan = await pool.formula(look, from, to).catch((error: Error) => {
        if (error instanceof NoAnswer) problems.push(`${pool.name}: ${error.message}`)
        return { ...pool.own, quote: () => Promise.reject(error) }
      })
      ways.push({ id: pool.id, name: pool.own.venue, stops: [plan], oneFormula: true })
    }
  }
  const measured = await Promise.all(ways.map(w => measure(w, rules, question)))

  // Our formula has to agree with the pool itself, on both sides of the edge and at the amount asked about.
  for (const { id, name, own } of pools) {
    const ours = measured.find(c => c.id === id)!
    const points = [...new Set([ours.largestPassing, ours.firstFailing, ours.asked?.amount])].flatMap(amount => {
      const mine = ours.points.find(p => p.amount === amount)?.stops[0]?.received
      return amount && mine ? [{ amount, mine }] : []
    })
    for (const { amount, mine } of points) {
      try {
        const theirs = (await own.quote(BigInt(amount), new Set())).received.toString()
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
