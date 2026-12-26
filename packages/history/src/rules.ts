import { formatUnits, mulDivFloor } from '@orbit/domain'
import { type Judge, NoAnswer, SaidNo, type StopPlan, shortfall, trip } from '@orbit/market'
import type { Name } from './datasets.ts'
import type { Dataset, Fact, Feed, Holds, Offer, Stable, Trade } from './facts.ts'
import { PRICE } from './read.ts'
import { type Asked, EMPTIED, canPay, pays } from './stable.ts'

/** Everything a monitor could have known at one moment, and nothing later. */
export type World = {
  now: number
  feeds: Feed[]
  trade: Trade | null
  offers: Map<string, Offer>
  pool: Holds | null
  bestShare: number
  /** Every pool of equal coins we know of, as we last saw it. Null when it may have changed unseen. */
  stables: Map<string, Stable | null>
  /** The coins that each of them could pay out at some time since we began to look, and which of those it cannot pay any more. */
  paid: Set<string>
  dry: Set<string>
}
export const emptyWorld = (now: number): World => ({
  now,
  feeds: [],
  trade: null,
  offers: new Map(),
  pool: null,
  bestShare: 0,
  stables: new Map(),
  paid: new Set(),
  dry: new Set(),
})

export function learn(w: World, fact: Fact) {
  if (fact.kind === 'trade') w.trade = fact
  else if (fact.kind === 'feed') w.feeds = [...w.feeds, fact].slice(-2)
  else if (fact.kind === 'offer') fact.amount === '0' ? w.offers.delete(fact.id) : w.offers.set(fact.id, fact)
  else if (fact.kind === 'pool') {
    w.pool = fact
    w.bestShare = Math.max(w.bestShare, shareValue(fact) ?? 0)
  } else if (fact.kind === 'stable') {
    w.stables.set(fact.pool, fact)
    for (const to of fact.coins.keys()) {
      const coin = `${fact.pool} ${to}`
      if (canPay(fact, to)) {
        w.paid.add(coin)
        w.dry.delete(coin)
      } else if (w.paid.has(coin)) w.dry.add(coin)
    }
  }
}
/** After a ledger we do not hold, anything can have happened to a pool. */
export function forget(w: World) {
  w.pool = null
  for (const pool of w.stables.keys()) w.stables.set(pool, null)
  w.dry.clear()
}

export type Verdict = { state: 'ok' | 'alarm' | 'cannot tell'; why: string }
export type Rule = {
  id: string
  name: string
  /** `ours`: Halley's limits, set before we looked at either incident. `afterwards`: designed knowing what happened, so it proves less. */
  origin: 'common practice' | 'what the pool did' | 'ours' | 'afterwards'
  /** `pool` asks about one of many pools. Without it, a rule speaks for all of them. */
  judge: (w: World, pool?: string) => Verdict | Promise<Verdict>
}

// Halley's own limits, the same as in config/mainnet/watch.json and packages/mirror/src/prices.ts.
export const SOURCES_APART_BPS = 150
const STOP_LOSS_BPS = 300
const TRIP_LOSS_BPS = 500
export const FEED_AGE = 900
export const TRADE_AGE = 3_600
const DOLLAR = 10_000_000n

const ok = (why: string): Verdict => ({ state: 'ok', why })
const alarm = (why: string): Verdict => ({ state: 'alarm', why })
const unsure = (why: string): Verdict => ({ state: 'cannot tell', why })
const usd = (price: bigint) => `$${Number(formatUnits(price, 14)).toFixed(price > PRICE ? 4 : 5)}`

export const tradePrice = (t: Trade) => mulDivFloor(BigInt(t.paid), PRICE, BigInt(t.amount))
/** Four fifths of this pool's value is BLND and one fifth is USDC, so its price is not simply one amount over the other. */
export const poolPrice = (p: Holds | null) => (p?.usdc && p.coin ? mulDivFloor(BigInt(p.usdc) * 4n, PRICE, BigInt(p.coin)) : null)
/** What stands behind one share. Honest trading can only raise it, whatever the price does. */
export const shareValue = (p: Holds | null) =>
  p?.usdc && p.coin && p.shares ? (Number(p.usdc) ** 0.2 * Number(p.coin) ** 0.8) / Number(p.shares) : null

const freshFeed = (w: World) => {
  const feed = w.feeds.at(-1)
  return feed && w.now - feed.at <= FEED_AGE ? feed : null
}
const freshTrade = (w: World) => (w.trade && w.now - w.trade.at <= TRADE_AGE ? w.trade : null)
/** Distance between two prices, in hundredths of a percent of the lower one. */
export function apart(a: bigint, b: bigint) {
  const [low, high] = a < b ? [a, b] : [b, a]
  // A price of nothing is as far from a real price as can be.
  return high === low ? 0n : low === 0n ? 1_000_000_000n : mulDivFloor(high - low, 10_000n, low)
}

const compareSources = (name: string, a: bigint | null, market: Trade | null): Verdict => {
  if (a === null || !market) return unsure('there are not two fresh prices to compare')
  const b = tradePrice(market)
  const text = `${name} says ${usd(a)} and the last trade on the open market was ${usd(b)}`
  return apart(a, b) > SOURCES_APART_BPS ? alarm(text) : ok(text)
}

/** Fills an amount from the offers that were open, best price first. */
function fill(offers: Offer[], give: bigint, sell: boolean): bigint {
  let [left, got] = [give, 0n]
  for (const o of offers) {
    const [has, price] = [BigInt(o.amount), BigInt(o.price)]
    // A sell offer holds the coin and wants USDC. A buy offer holds USDC and wants the coin.
    const takes = sell ? mulDivFloor(has, PRICE, price) : mulDivFloor(has, price, PRICE)
    const part = left < takes ? left : takes
    got += part === takes ? has : sell ? mulDivFloor(part, price, PRICE) : mulDivFloor(part, PRICE, price)
    left -= part
    if (left <= 0n) return got
  }
  throw new SaidNo('nobody is offering this trade', 'no_depth')
}
export function bookTrade(w: World, give: bigint, sell: boolean) {
  const side = [...w.offers.values()].filter(o => o.side === (sell ? 'buy' : 'sell'))
  side.sort((a, b) => (BigInt(a.price) < BigInt(b.price) ? -1 : 1) * (sell ? -1 : 1))
  return fill(side, give, sell)
}

/** Would a dollar sent through this market right now come home? The same check Halley runs on live markets. */
export async function dollarLap(w: World, amount = DOLLAR, protectedTrip = true) {
  const feed = freshFeed(w)
  const fair: Judge['fair'] = (from, _to, n) =>
    !feed ? null : from === 'USDC' ? mulDivFloor(n, PRICE, BigInt(feed.price)) : mulDivFloor(n, BigInt(feed.price), PRICE)
  const stop = (from: string, to: string): StopPlan => ({
    venue: 'Stellar DEX',
    from,
    to,
    basis: 'calculated',
    quote: n => ({ received: bookTrade(w, n, from !== 'USDC'), via: [] }),
  })
  const limit = (bps: number) => (protectedTrip ? bps : Number.MAX_SAFE_INTEGER)
  return trip([stop('USDC', 'USTRY'), stop('USTRY', 'USDC')], amount, {
    fair,
    stopLossBps: limit(STOP_LOSS_BPS),
    tripLossBps: limit(TRIP_LOSS_BPS),
  })
}

const trust = (what: string, known: (w: World) => boolean): Rule => ({
  id: 'trust',
  name: `Trust ${what}`,
  origin: 'common practice',
  judge: w => (known(w) ? ok('there is a fresh price') : unsure('there is no fresh price')),
})

export const twice = (withinBps: number): Rule => ({
  id: 'twice',
  name: 'Trust a price once the feed repeats it',
  origin: 'what the pool did',
  judge: w => {
    const [a, b] = w.feeds
    if (!a || !b || !freshFeed(w)) return unsure('the feed has not given two prices yet')
    return apart(BigInt(a.price), BigInt(b.price)) > withinBps
      ? alarm(`the feed jumped from ${usd(BigInt(a.price))} to ${usd(BigInt(b.price))}`)
      : ok(`the feed said ${usd(BigInt(b.price))} twice in a row`)
  },
})

const FEBRUARY: Rule[] = [
  trust('the newest price from the feed', w => freshFeed(w) !== null),
  twice(1_000),
  {
    id: 'sources',
    name: 'Two sources must agree',
    origin: 'ours',
    judge: w => compareSources('the feed', freshFeed(w) && BigInt(freshFeed(w)!.price), freshTrade(w)),
  },
  {
    id: 'lap',
    name: 'Would a dollar come home?',
    origin: 'ours',
    judge: async w => {
      const t = await dollarLap(w)
      const why = t.why ?? 'a dollar would come home'
      return t.state === 'healthy' ? ok(why) : t.state === 'unknown' ? unsure(why) : alarm(why)
    },
  },
]

const AUGUST: Rule[] = [
  trust("the pool's own price", w => poolPrice(w.pool) !== null),
  {
    id: 'sources',
    name: 'Two sources must agree',
    origin: 'ours',
    judge: w => compareSources('the pool', poolPrice(w.pool), freshTrade(w)),
  },
  {
    id: 'lap',
    name: 'Would a dollar come home?',
    origin: 'ours',
    // Buy BLND from the pool, less its 0.30% fee, and sell it at the last price on the open market.
    judge: w => {
      const [price, market] = [poolPrice(w.pool), freshTrade(w)]
      if (!price || !market) return unsure('the pool or the market has no price we can rely on')
      const home = mulDivFloor(mulDivFloor(DOLLAR * 997n, PRICE, price * 1_000n), tradePrice(market), PRICE)
      const lost = shortfall(DOLLAR, home)
      const why = `a dollar would come home as $${formatUnits(home, 7).slice(0, 6)}`
      return Math.abs(lost) > STOP_LOSS_BPS ? alarm(lost < 0 ? `${why}, which is suspiciously good` : why) : ok(why)
    },
  },
  {
    id: 'shares',
    name: "A share's backing must never fall",
    origin: 'afterwards',
    judge: w => {
      const value = shareValue(w.pool)
      if (!value) return unsure('we have not seen everything the pool holds')
      const fell = 1 - value / w.bestShare
      return fell > 0.005
        ? alarm(`each share has lost ${(fell * 100).toFixed(1)}% of what stands behind it`)
        : ok('each share is backed as well as before')
    },
  },
]

/** Would a dollar that is out in the other coin of this pool come home? The very check that Halley runs on live markets. */
export function homeFrom(w: World, { id, name, way, dollar }: Asked) {
  const [from, to] = way.map(i => name.split('/')[i]!) as [string, string]
  const quote = (amount: bigint) => {
    const pool = w.stables.get(id)
    if (!pool) throw new NoAnswer(`we have not seen what the ${name} pool holds`)
    if (pool.off) throw new SaidNo('its swaps are switched off')
    return { received: pays(pool, way[0], way[1], amount), via: [] }
  }
  // Nobody we ask sells these coins at a second price, and Halley never guesses one.
  const judge = { fair: () => null, stopLossBps: STOP_LOSS_BPS, tripLossBps: TRIP_LOSS_BPS }
  return trip([{ venue: name, from, to, basis: 'calculated', quote }], dollar, judge)
}
/** Pools that ran out of one coin while they still held another, since we began to look. */
export const ranDry = (w: World) =>
  [...w.stables].flatMap(([id, pool]) => {
    const gone = pool ? pool.coins.flatMap((_, i) => (w.dry.has(`${id} ${i}`) ? [i] : [])) : []
    return pool && gone.length && gone.length < pool.coins.length ? [{ id, coin: gone[0]! }] : []
  })

const DECEMBER: Rule[] = [
  {
    id: 'lap',
    name: 'Would a dollar come home from this pool?',
    origin: 'ours',
    judge: async (w, pool) => {
      const trips = await Promise.all(
        EMPTIED.filter(p => !pool || p.id === pool).map(async p => ({ name: p.name, ...(await homeFrom(w, p)) })),
      )
      const lost = trips.filter(t => t.state !== 'healthy' && t.state !== 'unknown')
      if (lost.length) return alarm(`a dollar would come home as $0 from ${lost.map(t => t.name).join(', ')}`)
      const open = trips.find(t => t.state === 'unknown')
      if (!open) return ok('a dollar would come home')
      return unsure(open.stops[0]!.received ? 'it still pays, but there is no second price to check that with' : open.why!)
    },
  },
  {
    id: 'kind',
    name: 'One pool of this kind is empty, so stop its whole kind',
    origin: 'afterwards',
    judge: w => {
      const [first] = ranDry(w)
      if (first) {
        const name = EMPTIED.find(p => p.id === first.id)?.name
        return alarm(`${name ? `the ${name} pool` : 'a pool'} has run out of ${name?.split('/')[first.coin] ?? 'a coin'}`)
      }
      return w.stables.size && [...w.stables.values()].every(p => p)
        ? ok('no pool of this kind has run out of a coin')
        : unsure('we have not seen what these pools hold')
    },
  },
]
/** Every record names its own rules. One incident's rules say nothing about another. */
const RULES: Record<Name, Rule[]> = {
  february: FEBRUARY,
  'february-ordinary': FEBRUARY,
  august: AUGUST,
  'august-ordinary': AUGUST,
  december: DECEMBER,
}
export function rulesFor(d: Pick<Dataset, 'name' | 'facts'>): Rule[] {
  if (!Object.hasOwn(RULES, d.name)) throw new RangeError(`there are no rules for "${d.name}"`)
  const rules = RULES[d.name as Name]
  // February's dollar lap needs an order book. Without one, silence would mean nothing.
  return rules !== FEBRUARY || d.facts.some(f => f.kind === 'offer') ? rules : rules.filter(r => r.id !== 'lap')
}
