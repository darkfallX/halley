import { Address, xdr } from '@stellar/stellar-sdk'
import { BPS, formatUnits, mulDivCeil, mulDivFloor, parseUnits } from '@orbit/domain'
import type { PaperLap, PaperState, PaperStop } from '@orbit/sdk'
import { NoAnswer, SaidNo, type Look } from './network.ts'
import type { FairPrice } from './prices.ts'
import type { Coin } from './watch.ts'

type Quote = { received: bigint; via: string[]; basis: PaperStop['basis']; warning?: string }
/** `visited` holds each market this lap already traded in, with the direction, such as "USDC > EURC". */
type Venue = { name: string; quote: (look: Look, from: Coin, to: Coin, amount: bigint, visited: Set<string>) => Promise<Quote> }
type Route = { id: string; name: string; stops: { venue: Venue; from: Coin; to: Coin }[] }

const address = (a: string) => new Address(a).toScVal()

const soroswap: Venue = {
  name: 'Soroswap USDC/EURC pool',
  async quote(look, from, to, amount) {
    const { assets, contracts } = look.network.watch
    const path = xdr.ScVal.scvVec([address(assets[from].contract), address(assets[to].contract)])
    const amounts = (await look.read(contracts.soroswapRouter.id, 'router_get_amounts_out', i128(amount), path)) as bigint[]
    if (amounts.length !== 2 || amounts[0] !== amount) throw new NoAnswer('the quote was for something else')
    return { received: amounts[1]!, via: [], basis: 'quoted' }
  },
}

const stellarDex: Venue = {
  name: 'Stellar DEX',
  async quote(look, from, to, amount, visited) {
    const { horizon, assets } = look.network.watch
    const [source, target] = [assets[from].issuer, assets[to].issuer]
    const query = new URLSearchParams(source ? { source_asset_type: 'credit_alphanum4', source_asset_code: from, source_asset_issuer: source } : { source_asset_type: 'native' })
    query.set('source_amount', formatUnits(amount, 7))
    query.set('destination_assets', target ? `${to}:${target}` : 'native')
    const { json } = await look.get(`${horizon}/paths/strict-send?${query}`)
    const records = (json as { _embedded?: { records?: PathRecord[] } })._embedded?.records
    if (!records) throw new NoAnswer('Horizon sent no list of paths')
    const options = records
      .filter(r => r.destination_asset_code === (target ? to : undefined) && r.destination_asset_issuer === (target ?? undefined))
      .map(r => {
        const assets = [nameOf(from, source), ...r.path.map(p => nameOf(p.asset_code ?? 'XLM', p.asset_issuer ?? null)), nameOf(to, target)]
        return { received: parseUnits(r.destination_amount, 7), via: r.path.map(p => p.asset_code ?? 'XLM'), markets: assets.slice(1).map((a, i) => `${assets[i]} > ${a}`) }
      })
      // A second trade in the same direction would get a worse price than this quote says. Coming back the
      // other way is fine: it meets different orders, and in a pool the first trade moved the price our way.
      .filter(o => !o.markets.some(m => visited.has(m)))
      .sort((a, b) => (a.received > b.received ? -1 : 1))
    const best = options[0]
    if (!best) throw new SaidNo(records.length ? 'every path repeats a trade this lap already made' : 'nobody is offering this trade')
    best.markets.forEach(m => visited.add(m))
    return { received: best.received, via: best.via, basis: 'quoted' }
  },
}
type PathRecord = { destination_amount: string; destination_asset_code?: string; destination_asset_issuer?: string; path: { asset_code?: string; asset_issuer?: string }[] }
const nameOf = (code: string, issuer: string | null) => (issuer ? `${code}:${issuer}` : 'XLM')

const RATE = 10n ** 12n
/** Lends the coins and takes them straight back. Works out both from the pool's own numbers and rounding. */
const blend: Venue = {
  name: 'Blend',
  async quote(look, from, _to, amount) {
    const { assets, contracts } = look.network.watch
    const [pool, coin] = [contracts.blendPool.id, assets[from].contract]
    const [config, reserve, cash] = (await Promise.all([look.read(pool, 'get_config'), look.read(pool, 'get_reserve', address(coin)), look.read(coin, 'balance', address(pool))])) as [
      { status: number },
      { config: { enabled: boolean; supply_cap: bigint }; data: { b_rate: bigint; b_supply: bigint } },
      bigint,
    ]
    // From Blend's own source: above 3 deposits are off, and above 1 borrowing is off.
    if (config.status > 3 || !reserve.config.enabled) throw new SaidNo('the pool is frozen and takes no deposits')
    const { b_rate, b_supply } = reserve.data
    if (mulDivFloor(b_supply, b_rate, RATE) + amount > reserve.config.supply_cap) throw new SaidNo('the deposit would go over the pool\'s limit')
    if (cash < amount) throw new SaidNo('the pool has too little cash to be sure of paying this back')
    return {
      received: mulDivFloor(mulDivFloor(amount, RATE, b_rate), b_rate, RATE),
      via: [],
      basis: 'calculated',
      ...(config.status > 1 ? { warning: 'borrowing is switched off, but deposits and withdrawals work' } : {}),
    }
  },
}

export const ROUTES: Route[] = [
  { id: 'R02', name: 'Three currencies on the Stellar DEX', stops: [{ venue: stellarDex, from: 'USDC', to: 'EURC' }, { venue: stellarDex, from: 'EURC', to: 'XLM' }, { venue: stellarDex, from: 'XLM', to: 'USDC' }] },
  { id: 'R03', name: 'Out through a Soroswap pool, home on the Stellar DEX', stops: [{ venue: soroswap, from: 'USDC', to: 'EURC' }, { venue: stellarDex, from: 'EURC', to: 'USDC' }] },
  { id: 'R04', name: 'Into Blend and back', stops: [{ venue: blend, from: 'USDC', to: 'USDC' }] },
]

/** What would happen to this much real money, right now, if it went round. Nothing is sent. */
export async function paperLap(look: Look, route: Route, amount: bigint, prices: Record<Coin, FairPrice>): Promise<PaperLap> {
  const { stopLossBps, lapLossBps } = look.network.watch.limits
  const stops: PaperStop[] = []
  const visited = new Set<string>()
  let held = amount
  for (const { venue, from, to } of route.stops) {
    const stop = await visit(look, venue, from, to, held, prices, visited, stopLossBps)
    stops.push(stop)
    if (stop.state !== 'healthy' && stop.state !== 'degraded') {
      return { route: route.id, name: route.name, amount: amount.toString(), state: stop.state, returned: null, lossBps: null, stoppedAt: venue.name, why: stop.why, stops }
    }
    held = BigInt(stop.received!)
  }
  const lossBps = shortfall(amount, held)
  const over = Math.abs(lossBps) > lapLossBps
  const warned = stops.find(s => s.state === 'degraded')
  return {
    route: route.id,
    name: route.name,
    amount: amount.toString(),
    state: over ? 'unsafe_under_policy' : warned ? 'degraded' : 'healthy',
    returned: held.toString(),
    lossBps,
    stoppedAt: null,
    why: over ? `the whole trip ${words(lossBps)}` : (warned?.why ?? null),
    stops,
  }
}

async function visit(look: Look, venue: Venue, from: Coin, to: Coin, paid: bigint, prices: Record<Coin, FairPrice>, visited: Set<string>, limit: number): Promise<PaperStop> {
  const stop = { venue: venue.name, from, to, basis: venue === blend ? ('calculated' as const) : ('quoted' as const), paid: paid.toString(), received: null, fair: null, lossBps: null, via: [] as string[] }
  const ended = (state: PaperState, fault: PaperStop['fault'], why: string | null, more: Partial<PaperStop> = {}): PaperStop => ({ ...stop, ...more, state, fault, why })
  let quote: Quote
  try {
    quote = await venue.quote(look, from, to, paid, visited)
  } catch (error) {
    if (error instanceof SaidNo) return ended('unavailable', 'market', error.message)
    return ended('unknown', 'ours', (error as Error).message)
  }
  const seen = { received: quote.received.toString(), via: quote.via }
  if (quote.received <= 0n) return ended('unsafe_under_policy', 'market', 'it would pay back nothing', seen)
  // The same coin needs no price: one USDC back for one USDC is fair, whatever a USDC is worth.
  const [a, b] = [prices[from].usd, prices[to].usd]
  if (from !== to && (a === null || b === null)) return ended('unknown', 'prices', `no agreed price for ${a === null ? from : to}`, seen)
  const fair = from === to ? paid : mulDivFloor(paid, a!, b!)
  if (fair <= 0n) return ended('unknown', 'prices', 'the amount is too small to judge', seen)
  const lossBps = shortfall(fair, quote.received)
  const judged = { ...seen, fair: fair.toString(), lossBps }
  if (Math.abs(lossBps) > limit) return ended('unsafe_under_policy', 'market', `it ${words(lossBps)}`, judged)
  return quote.warning ? ended('degraded', 'market', quote.warning, judged) : ended('healthy', null, null, judged)
}

/** Hundredths of a percent below what is fair, rounded against us. Below zero means more than fair. */
export function shortfall(fair: bigint, got: bigint): number {
  const missing = fair - got
  return Number(missing > 0n ? mulDivCeil(missing, BPS, fair) : -mulDivFloor(-missing, BPS, fair))
}
const words = (bps: number) => (bps > 0 ? `would lose ${(bps / 100).toFixed(2)}%` : `offers ${(-bps / 100).toFixed(2)}% more than is fair, which is suspicious`)
const i128 = (n: bigint) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: n >> 64n, lo: n & ((1n << 64n) - 1n) }))
