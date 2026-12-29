import { readFile } from 'node:fs/promises'
import { nativeToScVal } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { REAL_LOSS } from '@orbit/sdk'
import { type ChainEvent, ReadOnlyNetwork, SwapWatch, type Watch } from '../src/index.ts'

const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
const kept = JSON.parse(await readFile('evidence/swaps/2026-12-24.json', 'utf8')) as {
  transaction: { envelope_xdr: string }
  router: ChainEvent[]
  prices: { records: { timestamp: string }[] }
}
const NOW = Date.parse('2026-12-24T21:40:00Z')
const cursor = (ledger: number) => `${BigInt(ledger) << 32n}-0`

/** A small Stellar: pages of events, an empty one when there is no more, and Horizon as it was that evening. */
function world(pages: (ChainEvent[] | Error)[], prices = { there: true }) {
  const asked: { startLedger?: number; pagination: { cursor?: string } }[] = []
  const looked: string[] = []
  let page = 0
  const network = new ReadOnlyNetwork(watch, (async (url: string) => {
    looked.push(url)
    if (url.includes('/transactions/')) return new Response(JSON.stringify(kept.transaction))
    if (!prices.there) return new Response('busy', { status: 503 })
    return new Response(JSON.stringify({ _embedded: { records: url.includes('EURC') ? kept.prices.records : [] } }))
  }) as typeof fetch)
  network.provider = async () => ({ provider: { url: 'x', ledger: 500_000, ledgerAge: 1, oldest: 400_000 }, skipped: [] })
  network.ask = (async (_url: string, _question: string, params: (typeof asked)[number]) => {
    asked.push(params)
    const events = pages[page++] ?? []
    if (events instanceof Error) throw events
    return { events, cursor: cursor(events.length ? 450_000 + page : 500_001), latestLedger: 500_000 }
  }) as never
  return { watch: new SwapWatch(network, 60, 0), asked, looked }
}
const aquarius = (tx: string, from: string, to: string, at = '2026-12-24T21:36:57Z'): ChainEvent => ({
  id: tx,
  ledger: 1,
  ledgerClosedAt: at,
  contractId: watch.swaps.Aquarius.id,
  txHash: tx,
  topic: ['swap', [from, to]].map(t => nativeToScVal(t).toXDR('base64')),
  value: nativeToScVal(['pool', from, to, 1_000_000_000n, 1_060_000_000n]).toXDR('base64'),
})
const { USDC, EURC } = { USDC: watch.assets.USDC.contract, EURC: watch.assets.EURC.contract }

it('finds the real loss among honest swaps, with the limit the payer had set', async () => {
  const { watch: w } = world([[aquarius('b', EURC, USDC), aquarius('c', EURC, 'CSOMETHING')], kept.router])
  expect(w.report(NOW)).toMatchObject({ current: false, read: 0, since: null, until: null })
  await w.look(NOW)
  const seen = w.report(NOW)
  expect(seen).toMatchObject({
    current: true,
    read: 3,
    places: [
      { place: 'Soroswap', checked: 1, lost: 1 },
      { place: 'Aquarius', checked: 1, lost: 1 },
    ],
    notChecked: { otherCoins: 1, partOfMore: 0, noPrice: 0 },
    lost: 2,
  })
  expect(seen.worst[0]).toMatchObject({ tx: REAL_LOSS.tx, minimum: REAL_LOSS.minimum, lost: REAL_LOSS.lost })
  expect(seen.latest).toHaveLength(2)
  // Once nothing new comes any more, it stops vouching for it.
  expect(w.report(NOW + 11 * 60_000).current).toBe(false)
})

it('never says that nobody lost anything while the prices are still missing', async () => {
  const prices = { there: false }
  const { watch: w } = world([kept.router], prices)
  await expect(w.look(NOW)).rejects.toThrow()
  expect(w.report(NOW)).toMatchObject({ current: false, until: null, read: 1, lost: 0, notChecked: { noPrice: 1 } })
  prices.there = true
  await w.look(NOW)
  expect(w.report(NOW)).toMatchObject({ current: true, lost: 1 })
})

it('never judges one step of a longer trade', async () => {
  const steps = [aquarius('b', EURC, USDC), aquarius('b', USDC, 'CSOMETHING'), aquarius('b', 'CSOMETHING', EURC)]
  const other = [aquarius('d', 'CSOMETHING', EURC), aquarius('d', EURC, USDC)]
  // The second step may come on the next page.
  const { watch: w } = world([steps.slice(0, 1), [...steps.slice(1), ...other]])
  await w.look(NOW)
  expect(w.report(NOW)).toMatchObject({ read: 5, lost: 0, latest: [], notChecked: { otherCoins: 0, partOfMore: 5, noPrice: 0 } })
})

it('goes on where it was after an error, and counts nothing twice', async () => {
  const { watch: w, asked, looked } = world([kept.router, new Error('the provider went away'), [aquarius('b', EURC, USDC)], []])
  await expect(w.look(NOW)).rejects.toThrow('went away')
  expect(w.report(NOW)).toMatchObject({ read: 1, current: false })
  await w.look(NOW)
  await w.look(NOW + 60_000)
  expect(w.report(NOW)).toMatchObject({ read: 2, current: true })
  expect(asked[0]).toMatchObject({ startLedger: 400_500 })
  expect(asked.slice(1).every(a => a.startLedger === undefined && a.pagination.cursor)).toBe(true)
  // Each payer's own limit is asked for once.
  expect(looked.filter(url => url.includes(REAL_LOSS.tx))).toHaveLength(1)
})

it('starts the week again when it was away for longer than Stellar remembers', async () => {
  const { watch: w, asked } = world([kept.router, [], new Error('that ledger is gone'), []])
  await w.look(NOW)
  const later = NOW + 8 * 86_400_000
  await expect(w.look(later)).rejects.toThrow('gone')
  expect(w.report(later)).toMatchObject({ read: 0, current: false })
  await w.look(later)
  expect(asked.at(-1)).toMatchObject({ startLedger: 400_500 })
})

it('forgets what is older than a week', async () => {
  const { watch: w } = world([kept.router])
  await w.look(NOW)
  expect(w.report(NOW).read).toBe(1)
  await w.look(NOW + 8 * 86_400_000)
  expect(w.report(NOW + 8 * 86_400_000)).toMatchObject({ read: 0, lost: 0, worst: [], latest: [] })
})

it('knows what a coin last fetched on Stellar, from five minutes that are over, and nothing when it could not look', async () => {
  const prices = { there: true }
  const { watch: w } = world([[]], prices)
  expect(w.lately(NOW)).toEqual({ EURC: null, XLM: null })
  await w.look(NOW)
  const { EURC: euro, XLM } = w.lately(NOW)
  const over = kept.prices.records.filter(r => Number(r.timestamp) < NOW - 300_000 + 1) as { timestamp: string; avg: string }[]
  expect(euro).toBe(BigInt(over.at(-1)!.avg.replace('.', '')))
  // Nobody traded XLM that evening in what we kept.
  expect(XLM).toBeNull()
  expect(w.lately(NOW + 11 * 60_000)).toEqual({ EURC: null, XLM: null })
})
