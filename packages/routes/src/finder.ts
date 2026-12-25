import { formatUnits } from '@orbit/domain'
import { type Chain, Refused, address, symbol } from '@orbit/stellar'
import { REASONS_GUARD } from './reasons.ts'

/** What can be wrong with a place. */
export type Fault = 'pays less' | 'empty' | 'off price' | 'frozen' | 'silent' | 'lies'
export type Named = { name: string; id: string }
/** Where the dollar was when it was refused, and what else is on the same route. */
export type Scene = {
  guard: string
  policy: string
  route: string
  /** The account that carries the dollar. */
  owner: string
  pool: Named
  /** The coin that goes into the pool, and the one that must come out. */
  pays: Named
  gets: Named
  amount: bigint
  pools: Named[]
  prices: Named[]
}
/**
 * `place` and `fault` are null when we cannot tell. `short` is how much less than its word a pool paid, in hundredths of a percent.
 * `read` is what the answer rests on, so that anyone can look it up again.
 */
export type Finding = {
  place: string | null
  fault: Fault | null
  short?: number
  says: string
  read: { what: string; said: string }[]
}

type Pair = [bigint, bigint]
/** What was so when the trip failed. All of it is public, and none of it says who changed something, or how. */
export type Facts = {
  code: number | undefined
  by: string | undefined
  /** What the pool offered before the trade, what it said it had paid, and what really arrived. */
  offered: bigint | null
  promised: bigint | null
  arrived: bigint
  prices: { name: string; value: number; age: number }[]
  /** The oldest price that the rules of this route accept, in seconds. */
  oldestAllowed: number | null
  /** What each pool holds now. */
  pools: { name: string; holds: Pair }[]
  /** Does the coin that refused still allow the pool, and us, to hold it? */
  mayHold: { pool: boolean; us: boolean } | null
}
type Asking = Pick<Chain, 'read' | 'readTogether'>

const UNIT = 10_000_000n
/** A coin's own code for "this owner is frozen". Every asset contract on Stellar uses the same numbers. */
const COIN_FROZEN = 11
const [SILENT, DISAGREE, LOSES_TOO_MUCH, PAID_LESS] = [12, 13, 14, 16]
/** Two prices this close to each other are the same price. */
const SAME = 0.01

/**
 * Names the place and the reason, from the dollar's own refused trip and from what anyone can read on Stellar. If something changes
 * while we look, or does not answer, we say that we cannot tell. That is never a reason to accuse a place.
 */
export async function whatBroke(chain: Asking, error: unknown, at: Scene, now = Date.now()): Promise<Finding> {
  if (!(error instanceof Refused)) return unclear(`We could not finish asking: ${(error as Error).message}`)
  try {
    return judge(await factsOf(chain, error, at, now), at)
  } catch (problem) {
    return unclear(`Something changed while we looked: ${(problem as Error).message}`)
  }
}

const together = (all: Named[], method: string) => all.map(({ id }): [string, string] => [id, method])

/** Takes what it can from the trip itself, which cannot change any more, and asks for the rest. */
export async function factsOf(chain: Asking, error: Refused, at: Scene, now = Date.now()): Promise<Facts> {
  const by = error.by ?? at.guard
  const coin = [at.pays, at.gets].find(c => c.id === by)
  const heard = (id: string, method: string) => error.trip.answers.findLast(a => a.by === id && a.method === method)?.value
  const about = (...codes: (number | undefined)[]) => by === at.guard && codes.includes(error.code)
  const [priced, pooled] = [about(SILENT, DISAGREE, LOSES_TOO_MUCH), about(DISAGREE, LOSES_TOO_MUCH)]

  // The guard read all prices for one decision. If its record lacks one of them, all are asked again, about one and the same moment.
  const latest = async () => {
    const told = at.prices.map(p => heard(p.id, 'latest'))
    return (told.every(Boolean) ? told : await chain.readTogether(...together(at.prices, 'latest'))) as {
      price: bigint
      timestamp: bigint
    }[]
  }
  const rule = async () => heard(at.policy, 'active_policy') ?? (await chain.read(at.policy, 'active_policy', symbol(at.route)))
  const mayHold = (who: string) => chain.read(coin!.id, 'authorized', address(who)) as Promise<boolean>
  const [prices, rules, pools, allowed] = await Promise.all([
    priced ? latest() : [],
    priced ? (rule() as Promise<[number, { max_feed_age_secs: bigint }]>) : null,
    pooled ? (chain.readTogether(...together(at.pools, 'reserves')) as Promise<Pair[]>) : [],
    coin && error.code === COIN_FROZEN ? Promise.all([mayHold(at.pool.id), mayHold(at.owner)]) : null,
  ])
  return {
    code: error.code,
    by,
    offered: (heard(at.pool.id, 'quote') as bigint | undefined) ?? null,
    promised: (heard(at.pool.id, 'swap') as bigint | undefined) ?? null,
    arrived: error.trip.moves.filter(m => m.coin === at.gets.id && m.to === at.owner).reduce((sum, m) => sum + m.amount, 0n),
    prices: prices.map((p, i) => ({
      name: at.prices[i]!.name,
      value: Number(p.price) / Number(UNIT),
      age: Math.max(0, Math.floor(now / 1_000) - Number(p.timestamp)),
    })),
    oldestAllowed: rules && Number(rules[1].max_feed_age_secs),
    pools: pools.map((holds, i) => ({ name: at.pools[i]!.name, holds })),
    mayHold: allowed && { pool: allowed[0], us: allowed[1] },
  }
}

/** The whole of Halley's judgement. It asks nobody anything, so the same facts always give the same answer. */
export function judge(facts: Facts, at: Scene): Finding {
  const { by, code } = facts
  const coin = [at.pays, at.gets].find(c => c.id === by)
  if (coin && code === COIN_FROZEN && facts.mayHold) return frozen(facts.mayHold, coin, at)
  if (coin) return unclear(`The ${coin.name} refused with code ${code}.`)
  if (by !== at.guard) return unclear(`${at.pools.find(p => p.id === by)?.name ?? by} refused with code ${code}.`)
  if (code === PAID_LESS) return paysLess(facts, at)
  if (code === LOSES_TOO_MUCH) return losesTooMuch(facts, at)
  if (code === SILENT) return silent(facts)
  if (code === DISAGREE) return lies(facts)
  return unclear(`The guard refused: ${REASONS_GUARD[code ?? 0] ?? `code ${code}`}.`)
}

const unclear = (says: string, read: Finding['read'] = []): Finding => ({
  place: null,
  fault: null,
  says: `We cannot tell what it is. ${says}`,
  read,
})
/** Four figures are enough to see what is wrong. */
const show = (atoms: bigint) => String(Number(Number(formatUnits(atoms, 7)).toPrecision(4)))
const same = (a: number, b: number) => Math.abs(a / b - 1) <= SAME
/** What one of the first coin costs in the second, by what a pool holds. */
const own = ([first, second]: Pair) => Number(second) / Number(first)

function paysLess({ promised, arrived }: Facts, at: Scene): Finding {
  if (!promised || arrived >= promised) return unclear(`Less arrived than ${at.pool.name} offered, and we do not know how much.`)
  const short = Number(((promised - arrived) * 10_000n + promised / 2n) / promised)
  return {
    place: at.pool.name,
    fault: 'pays less',
    short,
    says: `${at.pool.name} pays ${(short / 100).toFixed(2)}% less than it says. It promised ${show(promised)} ${at.gets.name} and paid ${show(arrived)}.`,
    read: [
      { what: `What ${at.pool.name} said it paid`, said: show(promised) },
      { what: 'What arrived', said: show(arrived) },
    ],
  }
}

function losesTooMuch({ offered, pools, prices }: Facts, at: Scene): Finding {
  const holds = pools.find(p => p.name === at.pool.name)?.holds
  if (!holds || !prices.length) return unclear(`${at.pool.name} would lose too much, and we could not look into it.`)
  const values = prices.map(p => p.value)
  const [mine, fair] = [own(holds), (Math.min(...values) + Math.max(...values)) / 2]
  const read = [
    ...pools.map(p => ({ what: `What ${p.name} holds`, said: p.holds.map(show).join(' and ') })),
    ...prices.map(p => ({ what: `What ${p.name} says`, said: p.value.toFixed(4) })),
    ...(offered === null ? [] : [{ what: `What ${at.pool.name} offered for ${show(at.amount)}`, said: show(offered) }]),
  ]
  if (same(mine, fair)) {
    const out = offered === null ? '' : `, so ${show(at.amount)} ${at.pays.name} would come out as ${show(offered)}`
    const says = `${at.pool.name} is almost empty. It holds ${show(holds[0])} now${out}.`
    return { place: at.pool.name, fault: 'empty', says, read }
  }
  // If every pool has the same price, and only the price feeds say something else, then this pool is not the odd one out.
  if (pools.length > 1 && pools.every(p => same(own(p.holds), mine))) return unclear('The pools and the prices disagree.', read)
  const says = `${at.pool.name} has a price of its own. It says ${mine.toFixed(2)}, and the price feeds say ${fair.toFixed(2)}.`
  return { place: at.pool.name, fault: 'off price', says, read }
}

/** Both owners are asked, because a coin only says that one of them may not hold it. */
function frozen({ pool, us }: NonNullable<Facts['mayHold']>, coin: Named, at: Scene): Finding {
  const read = [
    { what: `May ${at.pool.name} hold the ${coin.name}`, said: pool ? 'yes' : 'no' },
    { what: `May our own account hold the ${coin.name}`, said: us ? 'yes' : 'no' },
  ]
  if (pool && us) return unclear(`The ${coin.name} said that someone is frozen, and now both of us are allowed to hold it.`, read)
  if (!us) {
    const who = pool ? `Our own ${coin.name} account is frozen.` : `Both ${at.pool.name} and our own ${coin.name} account are frozen.`
    const says = `${who} ${pool ? 'Its' : 'The'} issuer no longer lets us take or send any.`
    return { place: coin.name, fault: 'frozen', says, read }
  }
  const says = `${at.pool.name} is frozen. The issuer of the ${coin.name} no longer lets it take or pay any.`
  return { place: at.pool.name, fault: 'frozen', says, read }
}

function silent({ prices, oldestAllowed }: Facts): Finding {
  const read = prices.map(p => ({ what: `How old ${p.name} is`, said: long(p.age) }))
  const [oldest] = prices.filter(p => oldestAllowed !== null && p.age > oldestAllowed).sort((a, b) => b.age - a.age)
  if (!oldest) return unclear('The guard found too few fresh prices, and none looks old to us.', read)
  const says = `${oldest.name} has gone silent. Its last word is ${long(oldest.age)} old, and the rule allows ${long(oldestAllowed!)}.`
  return { place: oldest.name, fault: 'silent', says, read }
}

function lies({ prices, pools }: Facts): Finding {
  const witnesses = pools.map(p => ({ name: p.name, value: own(p.holds) }))
  const read = [...prices, ...witnesses].map(p => ({ what: `What ${p.name} says`, said: p.value.toFixed(4) }))
  // Two prices that disagree cannot say which of them is wrong. The pools can, if all of them side with the others.
  const backed = prices.filter(p => witnesses.length > 0 && witnesses.every(w => same(w.value, p.value)))
  const wrong = prices.filter(p => !backed.includes(p))
  if (!backed.length || wrong.length !== 1) return unclear('The prices disagree, and the pools do not settle it.', read)
  const [liar, honest] = [wrong[0]!, backed[0]!]
  const says = `${liar.name} is wrong. It says ${liar.value.toFixed(2)}, while ${honest.name} and the pools say ${honest.value.toFixed(2)}.`
  return { place: liar.name, fault: 'lies', says, read }
}

const long = (seconds: number) => {
  const [n, unit] =
    seconds < 120
      ? [seconds, 'second']
      : seconds < 7_200
        ? [seconds / 60, 'minute']
        : seconds < 172_800
          ? [seconds / 3_600, 'hour']
          : [seconds / 86_400, 'day']
  const whole = Math.round(n)
  return `${whole} ${unit}${whole === 1 ? '' : 's'}`
}
