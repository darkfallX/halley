import { scValToNative, xdr } from '@stellar/stellar-sdk'
import { NoAnswer } from '@orbit/market'
import type { CheckedSwap, RealSwap, SwapPlace } from '@orbit/sdk'
import type { ChainEvent, ReadOnlyNetwork } from './network.ts'
import type { Coin } from './watch.ts'

/** Swaps that other people really made, read from Stellar's records. We only look at them. */
export type Found = { place: SwapPlace; tx: string; at: string; swap: RealSwap | null }

/** What one event says was swapped. `swap` is empty when one of the coins is not one of ours. */
export function swapOf(event: ChainEvent, { swaps, assets }: ReadOnlyNetwork['watch']): Found | null {
  const place = (Object.keys(swaps) as SwapPlace[]).find(name => swaps[name].id === event.contractId)
  if (!place) return null
  const [first, second] = event.topic.slice(0, 2).map(t => scValToNative(xdr.ScVal.fromXDR(t, 'base64')) as unknown)
  const said = scValToNative(xdr.ScVal.fromXDR(event.value, 'base64')) as unknown
  let way: [from: string, to: string, paid: bigint, got: bigint]
  if (place === 'Soroswap') {
    if (first !== 'SoroswapRouter' || second !== 'swap') return null
    const { path, amounts } = said as { path: string[]; amounts: bigint[] }
    way = [path[0]!, path.at(-1)!, amounts[0]!, amounts.at(-1)!]
  } else {
    if (first !== 'swap') return null
    const [, from, to, paid, got] = said as [unknown, string, string, bigint, bigint]
    way = [from, to, paid, got]
  }
  const [from, to] = way.slice(0, 2).map(id => (Object.keys(assets) as Coin[]).find(c => assets[c].contract === id))
  const [, , paid, got] = way
  const about = { place, tx: event.txHash, at: event.ledgerClosedAt }
  const ours = from && to && from !== to && paid > 0n
  return { ...about, swap: ours ? { ...about, from, to, paid: `${paid}`, got: `${got}` } : null }
}

/** One page of swaps, and where the next one starts. */
export async function readSwaps(network: ReadOnlyNetwork, url: string, from: { ledger: number } | { cursor: string }) {
  const filters = [{ type: 'contract', contractIds: Object.values(network.watch.swaps).map(s => s.id) }]
  const start =
    'cursor' in from ? { pagination: { limit: 1_000, cursor: from.cursor } } : { startLedger: from.ledger, pagination: { limit: 1_000 } }
  const answer = await network.ask(url, 'getEvents', { filters, ...start })
  // A cursor starts with the ledger it has got to, in its top 32 bits.
  const reached = Number(BigInt(answer.cursor.split('-')[0]!) >> 32n)
  return {
    found: answer.events.flatMap(e => swapOf(e, network.watch) ?? []),
    cursor: answer.cursor,
    done: reached >= answer.latestLedger,
  }
}

/** What a coin was worth in dollars on Stellar's own exchange, every five minutes. The numbers have 7 decimals. */
export type Rates = Record<'EURC' | 'XLM', Map<number, bigint>>
export const FIVE_MINUTES = 300_000
const ONE = 10_000_000n
const PAGE = 200

/** One page of those prices from Horizon, from `since` on. Returns the time to go on from, or null when there is no more. */
export async function readRates(
  network: ReadOnlyNetwork,
  coin: 'EURC' | 'XLM',
  since: number,
  until: number,
  into: Rates,
): Promise<number | null> {
  const { assets, horizon } = network.watch
  const base =
    coin === 'XLM'
      ? 'base_asset_type=native'
      : `base_asset_type=credit_alphanum4&base_asset_code=${coin}&base_asset_issuer=${assets[coin].issuer}`
  const start = Math.floor(since / FIVE_MINUTES) * FIVE_MINUTES
  const { json } = await network.get(
    `${horizon}/trade_aggregations?${base}&counter_asset_type=credit_alphanum4&counter_asset_code=USDC&counter_asset_issuer=${assets.USDC.issuer}` +
      `&start_time=${start}&end_time=${until}&resolution=${FIVE_MINUTES}&order=asc&limit=${PAGE}`,
  )
  const rows = (json as { _embedded?: { records: { timestamp: string; avg: string }[] } })._embedded?.records
  if (!rows) throw new NoAnswer('Horizon sent no prices')
  for (const row of rows) into[coin].set(Number(row.timestamp) / FIVE_MINUTES, atoms(row.avg))
  return rows.length < PAGE ? null : Number(rows.at(-1)!.timestamp) + FIVE_MINUTES
}
function atoms(price: string) {
  const [whole, part = ''] = price.split('.')
  return BigInt(whole!) * ONE + BigInt(part.padEnd(7, '0').slice(0, 7))
}

/**
 * What `paid` was worth in the other coin, in each of the three nearest stretches of five minutes, none more than a quarter of an
 * hour away. We take the lowest. A price that was just moving can then never make an honest swap look like a loss.
 * A swap on that same exchange moved the price in its own five minutes, so those do not count for it (`moved`).
 */
export function worth(
  { from, to, at, paid }: Pick<RealSwap, 'from' | 'to' | 'at' | 'paid'>,
  rates: Rates,
  moved = false,
): { fair: bigint; dollars: bigint } | null {
  const now = Math.floor(Date.parse(at) / FIVE_MINUTES)
  const dollarsFor = (coin: Coin, slot: number) => (coin === 'USDC' ? ONE : rates[coin].get(slot))
  const near = (moved ? [-1, 1, -2, 2, -3, 3] : [0, -1, 1, -2, 2, -3, 3]).flatMap(d => {
    const [a, b] = [dollarsFor(from, now + d), dollarsFor(to, now + d)]
    return a && b ? { fair: (BigInt(paid) * a) / b, dollars: b } : []
  })
  if (near.length < 3) return null
  return near.slice(0, 3).reduce((low, one) => (one.fair < low.fair ? one : low))
}

/** Puts a swap next to what the same money was worth on Stellar's own exchange. Null when there was no price in those minutes. */
export function check<S extends Omit<RealSwap, 'place'>>(
  swap: S,
  rates: Rates,
  moved = false,
): (S & Pick<CheckedSwap, 'fair' | 'lossBps' | 'lost'>) | null {
  const there = worth(swap, rates, moved)
  if (!there || there.fair <= 0n) return null
  const missing = there.fair - BigInt(swap.got)
  return {
    ...swap,
    fair: `${there.fair}`,
    lossBps: Number((missing * 10_000n) / there.fair),
    lost: `${(missing * there.dollars) / ONE}`,
  }
}

type Call = { contract_address: string; function_name: string; args: Record<string, string>[] }
/** The routers' swaps by name, and which argument is the least that the payer takes. */
export const LEAST: Record<string, [paid: number, least: number]> = {
  swap_exact_tokens_for_tokens: [0, 1],
  swap_chained: [3, 4],
  swap_split: [4, 5],
  swap: [5, 6],
}

/** The least that the payer said they would take, from their own signed transaction. */
export function minimumIn(
  envelope: string,
  swap: Pick<RealSwap, 'paid' | 'place'>,
  network: Pick<ReadOnlyNetwork, 'watch'>,
): string | null {
  const router = network.watch.swaps[swap.place].id
  const search = (part: unknown): string | null => {
    if (!part || typeof part !== 'object') return null
    const { contract_address, function_name, args } = part as Partial<Call>
    if (contract_address === router && args && function_name && LEAST[function_name]) {
      const [paid, least] = LEAST[function_name].map(i => args[i]?.i128 ?? args[i]?.u128)
      if (paid === swap.paid && least !== undefined) return least
    }
    for (const inner of Object.values(part)) {
      const found = search(inner)
      if (found !== null) return found
    }
    return null
  }
  return search(xdr.TransactionEnvelope.fromXDR(envelope, 'base64').toJSON())
}

/** Asks Horizon for the transaction, and reads the payer's own limit in it. */
export async function minimumOf(network: ReadOnlyNetwork, swap: RealSwap): Promise<string | null> {
  const { json } = await network.get(`${network.watch.horizon}/transactions/${swap.tx}`)
  const { envelope_xdr } = json as { envelope_xdr?: string }
  if (!envelope_xdr) throw new NoAnswer('Horizon sent no transaction')
  return minimumIn(envelope_xdr, swap, network)
}
