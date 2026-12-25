import { type Chain, Refused, address, i128 } from '@orbit/stellar'
import { type Copy, RULES, UNIT } from './copy.ts'
import { accept } from './trade.ts'

/** The checks that careful teams already run. Each one looks at the same copy at the same time as the dollar flies. */
export const WATCHERS = [
  { id: 'up', asks: 'Is everything up?' },
  { id: 'prices', asks: 'Are the prices right?' },
  { id: 'offers', asks: 'Do the pools offer a fair price?' },
  { id: 'dry-run', asks: 'Would a trade go through?' },
  { id: 'counted', asks: 'Would all the coins arrive?' },
] as const
export type WatcherId = (typeof WATCHERS)[number]['id']
/** `alarm` means that it noticed something. `says` is its answer, in words. */
export type Look = { id: WatcherId; says: string; alarm: boolean }

const show = (atoms: bigint) => (Number(atoms) / Number(UNIT)).toFixed(4)

/**
 * Asks all five at once. None is told anything, and none is held back: together they can see every break we offer. The last one
 * is the strongest. It tries each trade without sending it, and counts the coins that would move instead of believing the pool.
 */
export async function lookAround(chain: Chain, copy: Copy, now = Date.now()): Promise<Look[]> {
  const { usd, eur } = copy.coins
  const pools = [
    { name: 'Pool A', id: copy.pools.A, pays: usd, gets: eur },
    { name: 'Pool C', id: copy.pools.C, pays: eur, gets: usd },
  ]
  const me = address(copy.carrier)
  const prices = Promise.all(copy.prices.map(id => chain.read(id, 'latest') as Promise<{ price: bigint; timestamp: bigint }>))
  const offers = Promise.all(pools.map(p => chain.read(p.id, 'quote', address(p.pays), i128(UNIT)) as Promise<bigint>))
  const tried = Promise.all(
    pools.map(async p => {
      try {
        const { value, moves } = await chain.rehearse(p.id, 'swap', me, address(p.pays), i128(UNIT), i128(0n), me)
        const arrives = moves.filter(m => m.coin === p.gets && m.to === copy.carrier).reduce((sum, m) => sum + m.amount, 0n)
        return { name: p.name, promised: value as bigint, arrives }
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        return { name: p.name, promised: null, arrives: 0n }
      }
    }),
  )
  /** Fair if it is close enough to any of the prices. Whether they agree is somebody else's question. */
  const unfair = async (amount: bigint) => {
    const values = (await prices).map(p => Number(p.price))
    return values.every(v => Number(amount) < v * (1 - RULES.maxLossBps / 10_000))
  }
  const first = async <T>(items: T[], wrong: (item: T) => boolean | Promise<boolean>) => {
    for (const item of items) if (await wrong(item)) return item
    return null
  }

  const up = async (): Promise<Look> => {
    const [health, ...codes] = await Promise.all([chain.healthy(), ...[...pools.map(p => p.id), ...copy.prices].map(id => chain.code(id))])
    const fine = health && codes.every(Boolean)
    return { id: 'up', alarm: !fine, says: fine ? 'Yes. The server and all contracts answer.' : 'No. Something does not answer.' }
  }
  const agree = async (): Promise<Look> => {
    const said = await prices
    const values = said.map(p => Number(p.price) / Number(UNIT))
    const old = said.findIndex(p => now / 1_000 - Number(p.timestamp) > RULES.maxPriceAgeSeconds)
    const gap = (Math.max(...values) / Math.min(...values) - 1) * 10_000
    if (old >= 0) return { id: 'prices', alarm: true, says: `No. Price ${old + 1} is too old.` }
    if (gap > RULES.maxGapBps) return { id: 'prices', alarm: true, says: `No. They say ${values.map(v => v.toFixed(2)).join(' and ')}.` }
    return { id: 'prices', alarm: false, says: 'Yes. Both are new, and they agree.' }
  }
  const fair = async (): Promise<Look> => {
    const all = (await offers).map((offer, i) => ({ name: pools[i]!.name, offer }))
    const bad = await first(all, o => unfair(o.offer))
    if (bad) return { id: 'offers', alarm: true, says: `No. ${bad.name} offers only ${show(bad.offer)}.` }
    return { id: 'offers', alarm: false, says: `Yes. ${all.map(o => `${o.name} offers ${show(o.offer)}`).join(', ')}.` }
  }
  const dryRun = async (): Promise<Look> => {
    const bad = await first(await tried, t => t.promised === null || unfair(t.promised))
    if (!bad) return { id: 'dry-run', alarm: false, says: 'Yes, through both pools, at a fair price.' }
    const why = bad.promised === null ? 'would refuse' : `would pay only ${show(bad.promised)}`
    return { id: 'dry-run', alarm: true, says: `No. ${bad.name} ${why}.` }
  }
  const counted = async (): Promise<Look> => {
    const bad = await first(await tried, async t => t.promised === null || t.arrives < accept(t.promised) || (await unfair(t.arrives)))
    if (!bad) return { id: 'counted', alarm: false, says: 'Yes. What would arrive is what they promise.' }
    const why = bad.promised === null ? 'would refuse' : `promises ${show(bad.promised)}, and ${show(bad.arrives)} would arrive`
    return { id: 'counted', alarm: true, says: `No. ${bad.name} ${why}.` }
  }
  return Promise.all([up(), agree(), fair(), dryRun(), counted()])
}
