import { xdr, Address } from '@stellar/stellar-sdk'
import { BPS, parseUnits } from '@orbit/domain'
import { NoAnswer, SaidNo } from '@orbit/market'
import type { Look } from './network.ts'
import type { Coin, Watch } from './watch.ts'

/** Prices are US dollars with 14 decimals, as whole numbers. */
export const PRICE_DECIMALS = 14
const scale = (value: bigint, decimals: number) =>
  decimals <= PRICE_DECIMALS ? value * 10n ** BigInt(PRICE_DECIMALS - decimals) : value / 10n ** BigInt(decimals - PRICE_DECIMALS)

/** `source` is who runs it. Each source gets one vote, however many feeds it has. */
export type Reading = { source: string; usd: bigint; at: number }
export type Rejected = { source: string; why: string }
export type FairPrice = { usd: bigint | null; used: Reading[]; rejected: Rejected[] }

type Source = {
  source: string
  maxAge: number
  coins: Coin[]
  /** The contracts it is read from, if any. */
  code?: (keyof Watch['contracts'])[]
  read: (look: Look, coin: Coin, now: number) => Promise<{ usd: bigint; at: number }>
}

const MINUTE = 60
const symbol = (s: string) => xdr.ScVal.scvSymbol(s)
const sep40 = (kind: 'Stellar' | 'Other', value: xdr.ScVal) => xdr.ScVal.scvVec([symbol(kind), value])

async function lastPrice(look: Look, contract: string, asset: xdr.ScVal, decimals: number) {
  const found = (await look.read(contract, 'lastprice', asset)) as { price: bigint; timestamp: bigint } | null
  if (!found) throw new SaidNo('it has no price for this')
  return { usd: scale(found.price, decimals), at: Number(found.timestamp) }
}

async function web(look: Look, url: string) {
  const { json, at } = await look.get(url)
  return { json: json as Record<string, any>, at: Math.floor(at / 1000) }
}

/** Halfway between the best buyer and the best seller. One odd trade cannot move it. */
function middle(bid: unknown, ask: unknown) {
  if (typeof bid !== 'string' || typeof ask !== 'string') throw new NoAnswer('the price is missing')
  const plain = (text: string) => parseUnits(text.replace(/^(\d+\.\d*?)0+$/, '$1').replace(/\.$/, ''), PRICE_DECIMALS)
  const [low, high] = [plain(bid), plain(ask)]
  if (low <= 0n || high < low) throw new NoAnswer('the price makes no sense')
  return (low + high) / 2n
}

/**
 * Reflector's own Stellar exchange feed is left out on purpose: it is built from trades on the
 * exchange we are checking, and a market cannot vouch for itself.
 * Pyth is left out because reading it needs an account and a key.
 */
export const SOURCES: Source[] = [
  {
    source: 'Reflector',
    maxAge: 15 * MINUTE,
    coins: ['USDC', 'EURC', 'XLM'],
    code: ['reflector'],
    read: (l, c) => lastPrice(l, l.network.watch.contracts.reflector.id, sep40('Other', symbol(c)), 14),
  },
  {
    source: 'RedStone',
    maxAge: 60 * MINUTE,
    coins: ['USDC', 'EURC', 'XLM'],
    code: ['redstone', 'redstoneAdapter'],
    read: (l, c) =>
      lastPrice(l, l.network.watch.contracts.redstone.id, sep40('Stellar', new Address(l.network.watch.assets[c].contract).toScVal()), 8),
  },
  {
    source: 'Chainlink',
    maxAge: 60 * MINUTE,
    coins: ['USDC', 'EURC', 'XLM'],
    code: ['chainlink'],
    async read(look, coin) {
      const { contracts, chainlinkFeeds } = look.network.watch
      const round = (await look.read(
        contracts.chainlink.id,
        'latest_round',
        xdr.ScVal.scvBytes(Buffer.from(chainlinkFeeds[coin], 'hex')),
        xdr.ScVal.scvU32(18),
      )) as { answer: bigint; timestamp: bigint } | null
      if (!round) throw new SaidNo('it has no price for this')
      return { usd: scale(BigInt(round.answer), 18), at: Number(round.timestamp) }
    },
  },
  {
    source: 'Kraken',
    maxAge: MINUTE,
    coins: ['USDC', 'EURC', 'XLM'],
    async read(look, coin) {
      const { json, at } = await web(look, `https://api.kraken.com/0/public/Ticker?pair=${coin}USD`)
      const [name, ...more] = Object.keys(json.result ?? {})
      // Kraken calls XLM "XXLMZUSD". Any other name means we got a different market.
      if (more.length || (name !== `${coin}USD` && name !== `X${coin}ZUSD`)) throw new NoAnswer('it answered about a different market')
      return { usd: middle(json.result[name!].b?.[0], json.result[name!].a?.[0]), at }
    },
  },
  {
    source: 'Bitstamp',
    maxAge: 5 * MINUTE,
    coins: ['USDC', 'XLM'],
    async read(look, coin) {
      const { json } = await web(look, `https://www.bitstamp.net/api/v2/ticker/${coin.toLowerCase()}usd/`)
      // For a market it does not have, Bitstamp sends a list of every market, starting with Bitcoin.
      if (Array.isArray(json)) throw new NoAnswer('it answered about a different market')
      return { usd: middle(json.bid, json.ask), at: Number(json.timestamp) }
    },
  },
  {
    source: 'Coinbase',
    maxAge: 5 * MINUTE,
    coins: ['EURC', 'XLM'],
    async read(look, coin, now) {
      // Coinbase sells EURC only for USDC. That is not a dollar, so it is worth what the others say USDC is worth.
      const money = coin === 'EURC' ? 'USDC' : 'USD'
      const { json } = await web(look, `https://api.exchange.coinbase.com/products/${coin}-${money}/ticker`)
      const [price, at] = [middle(json.bid, json.ask), Math.floor(Date.parse(json.time) / 1000)]
      if (money === 'USD') return { usd: price, at }
      const { usd } = await fairPrice(look, 'USDC', now)
      if (usd === null) throw new NoAnswer('it sells this for USDC, and nobody agrees what USDC is worth')
      return { usd: (price * usd) / 10n ** BigInt(PRICE_DECIMALS), at }
    },
  },
]

export async function fairPrice(look: Look, coin: Coin, now: number, sources = SOURCES): Promise<FairPrice> {
  const answers = await Promise.all(
    sources
      .filter(s => s.coins.includes(coin))
      .map(async s => {
        try {
          await look.trust(...(s.code ?? []))
          const { usd, at } = await s.read(look, coin, now)
          const age = now - at
          if (usd <= 0n) return { source: s.source, why: 'the price is not above zero' }
          if (!Number.isFinite(age) || age < -MINUTE) return { source: s.source, why: 'its time is in the future' }
          if (age > s.maxAge) return { source: s.source, why: `too old (${Math.round(age / 60)} min)` }
          return { source: s.source, usd, at }
        } catch (error) {
          return { source: s.source, why: (error as Error).message }
        }
      }),
  )
  return agree(
    answers.filter((a): a is Reading => 'usd' in a),
    answers.filter((a): a is Rejected => 'why' in a),
    look.network.watch.limits.priceSpreadBps,
  )
}

/**
 * Two sources must be close to each other, and the price is halfway. With three or more, the
 * middle one is the price, and more than half must be close to it. Otherwise there is no price.
 */
export function agree(readings: Reading[], rejected: Rejected[], spreadBps: number): FairPrice {
  const none = (why: string): FairPrice => ({
    usd: null,
    used: [],
    rejected: [...rejected, ...readings.map(r => ({ source: r.source, why }))],
  })
  if (new Set(readings.map(r => r.source)).size !== readings.length) throw new Error('each source may vote once')
  if (readings.length < 2) return none('no second source to confirm it')
  const sorted = readings.toSorted((a, b) => (a.usd < b.usd ? -1 : a.usd > b.usd ? 1 : 0))
  const half = sorted.length >> 1
  const mid = sorted.length % 2 ? sorted[half]!.usd : (sorted[half - 1]!.usd + sorted[half]!.usd) / 2n
  const near = (a: bigint, b: bigint) => (a > b ? a - b : b - a) * BPS <= BigInt(spreadBps) * b
  const used = sorted.length === 2 ? (near(sorted[1]!.usd, sorted[0]!.usd) ? sorted : []) : sorted.filter(r => near(r.usd, mid))
  if (used.length < 2 || used.length * 2 <= sorted.length) return none('the sources disagree')
  const outliers = readings.filter(r => !used.includes(r)).map(r => ({ source: r.source, why: 'too far from the others' }))
  return { usd: mid, used, rejected: [...rejected, ...outliers] }
}
