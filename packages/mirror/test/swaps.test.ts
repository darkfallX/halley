import { readFile } from 'node:fs/promises'
import { nativeToScVal } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { REAL_LOSS, type RealSwap, halleysMinimum, lostMoney } from '@orbit/sdk'
import {
  type ChainEvent,
  type Rates,
  ReadOnlyNetwork,
  type Watch,
  check,
  minimumIn,
  minimumOf,
  readRates,
  readSwaps,
  swapOf,
  worth,
} from '../src/index.ts'

const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
const kept = JSON.parse(await readFile('evidence/swaps/2026-12-24.json', 'utf8')) as {
  transaction: { envelope_xdr: string; created_at: string; hash: string }
  router: ChainEvent[]
  pool: ChainEvent[]
  prices: { records: { timestamp: string; avg: string }[] }
  next: { ledger: number; hash: string; moved: { coin: string; amount: string; from: string; to: string }[] }
}
const { USDC, EURC, XLM } = Object.fromEntries(Object.entries(watch.assets).map(([c, a]) => [c, a.contract])) as Record<
  'USDC' | 'EURC' | 'XLM',
  string
>
const none = (): Rates => ({ EURC: new Map(), XLM: new Map() })
/** Horizon, with what it told us on 28 December. */
const horizon = (rows: object[] | null, seen: string[] = []): typeof fetch =>
  (async (url: string) => {
    seen.push(String(url))
    return new Response(JSON.stringify(rows ? { _embedded: { records: rows } } : { status: 429 }))
  }) as typeof fetch
const rates = async () => {
  const into = none()
  const at = Date.parse(REAL_LOSS.at)
  expect(await readRates(new ReadOnlyNetwork(watch, horizon(kept.prices.records)), 'EURC', at - 600_000, at, into)).toBeNull()
  return into
}

it("works the real loss out again from Stellar's own records", async () => {
  const found = kept.router.map(e => swapOf(e, watch))
  const { minimum, fair, lossBps, lost, pool, next, ...swap } = REAL_LOSS
  expect(found).toEqual([{ place: 'Soroswap', tx: swap.tx, at: swap.at, swap }])
  expect(kept.transaction).toMatchObject({ hash: swap.tx, created_at: swap.at })
  expect(minimumIn(kept.transaction.envelope_xdr, swap, { watch })).toBe(minimum)
  const answer = check(swap, await rates())!
  expect(answer).toEqual({ ...swap, fair, lossBps, lost })
  expect(lostMoney(answer)).toBe(true)
  // Their own minimum let it through. Ours would not have.
  expect(BigInt(swap.got) > BigInt(minimum)).toBe(true)
  expect(BigInt(swap.got) < BigInt(halleysMinimum(fair))).toBe(true)
  expect(pool).toEqual({ EURC: '74481587988', USDC: '79472330407' })
})

it('shows that the better price was really there: somebody else took it in the same ledger', () => {
  const { hash, ledger, moved } = kept.next
  const atoms = (coin: string, i: number) =>
    moved
      .filter(m => m.coin === coin)
      .at(i)!
      .amount.replace('.', '')
  expect([hash, ledger]).toEqual([REAL_LOSS.next.tx, kept.router[0]!.ledger])
  expect(moved[0]!.to).toBe(watch.contracts.soroswapPool.id)
  expect([atoms('USDC', 0), atoms('USDC', -1)]).toEqual([REAL_LOSS.next.paid, REAL_LOSS.next.got])
  expect(moved.at(-1)!.to).toBe(moved[0]!.from)
})

const event = (contractId: string, topic: unknown[], value: unknown, tx = 'a'): ChainEvent => ({
  id: tx,
  ledger: 1,
  ledgerClosedAt: '2026-12-24T21:36:57Z',
  contractId,
  txHash: tx,
  topic: topic.map(t => nativeToScVal(t).toXDR('base64')),
  value: nativeToScVal(value).toXDR('base64'),
})

it('reads both routers, and prices only the coins it knows', () => {
  const { Aquarius, Soroswap } = watch.swaps
  const swap = (from: string, to: string) =>
    swapOf(event(Aquarius.id, ['swap', [from, to], 'GX'], ['pool', from, to, 50_000_000n, 40_000_000n]), watch)
  expect(swap(USDC, XLM)).toMatchObject({ place: 'Aquarius', swap: { from: 'USDC', to: 'XLM', paid: '50000000', got: '40000000' } })
  expect(swap(USDC, 'CSOMETHING')).toMatchObject({ swap: null })
  expect(swap(USDC, USDC)).toMatchObject({ swap: null })
  // A longer way on Soroswap: what went in at the start, and what came out at the end.
  const long = { path: [EURC, 'CSOMETHING', USDC], amounts: [7n, 8n, 9n], to: 'GX' }
  expect(swapOf(event(Soroswap.id, ['SoroswapRouter', 'swap'], long), watch)?.swap).toMatchObject({
    from: 'EURC',
    to: 'USDC',
    paid: '7',
    got: '9',
  })
  expect(swapOf(event(Soroswap.id, ['SoroswapRouter', 'add'], long), watch)).toBeNull()
  expect(swapOf(event(Aquarius.id, ['deposit', [USDC, XLM]], 1n), watch)).toBeNull()
  expect(swapOf(event(watch.contracts.blendPool.id, ['swap'], 1n), watch)).toBeNull()
})

const swap = (more: Partial<RealSwap> = {}): RealSwap => ({
  tx: 'a',
  at: '2026-12-24T21:36:57Z',
  place: 'Soroswap',
  from: 'EURC',
  to: 'USDC',
  paid: '1000000000',
  got: '1000000000',
  ...more,
})
const slot = Math.floor(Date.parse('2026-12-24T21:36:57Z') / 300_000)
const around = (coin: 'EURC' | 'XLM', ...prices: bigint[]): Rates => ({
  ...none(),
  [coin]: new Map(prices.map((p, i) => [slot - 1 + i, p])),
})

it('never calls an honest swap a loss because the price was just moving', () => {
  // The euro went from 1.00 to 1.10 within these minutes. Either could have been the price, so the lower one counts.
  const moving = around('EURC', 10_000_000n, 11_000_000n, 11_000_000n)
  expect(worth(swap(), moving)).toMatchObject({ fair: 1_000_000_000n })
  expect(lostMoney(check(swap(), moving)!)).toBe(false)
  expect(lostMoney(check(swap(), around('EURC', 11_000_000n, 11_000_000n, 11_000_000n))!)).toBe(true)
})

it('gives no verdict without three prices close by', () => {
  expect(check(swap(), around('EURC', 11_000_000n, 11_000_000n))).toBeNull()
  expect(check(swap({ at: '2026-12-24T23:00:00Z' }), around('EURC', 11_000_000n, 11_000_000n, 11_000_000n))).toBeNull()
  expect(check(swap({ to: 'XLM' }), around('EURC', 11_000_000n, 11_000_000n, 11_000_000n))).toBeNull()
})

it('counts a loss from 0.5% and ten cents on, and a gain is never one', () => {
  const at = around('EURC', 10_000_000n, 10_000_000n, 10_000_000n)
  const lost = (paid: string, got: string) => lostMoney(check(swap({ paid, got }), at)!)
  expect(lost('1000000000', '995000000')).toBe(true)
  expect(lost('1000000000', '995100001')).toBe(false)
  expect(lost('190000000', '189000000')).toBe(true)
  expect(lost('19000000', '18100000')).toBe(false)
  expect(lost('1000000000', '1100000000')).toBe(false)
  // Paid in dollars, whatever coin was bought.
  const xlm = check(swap({ from: 'USDC', to: 'XLM', got: '8000000000' }), around('XLM', 1_000_000n, 1_000_000n, 1_000_000n))!
  expect(xlm).toMatchObject({ fair: '10000000000', lossBps: 2_000, lost: '200000000' })
})

it('reads on from page to page, and only from the network we approved', async () => {
  const asked: object[] = []
  const network = new ReadOnlyNetwork(watch)
  network.ask = (async (_url: string, question: string, params: object) => {
    asked.push({ question, ...params })
    return { events: kept.router, cursor: `${BigInt(asked.length * 1_000) << 32n}-0`, latestLedger: 2_000 }
  }) as never
  const first = await readSwaps(network, 'x', { ledger: 5 })
  expect(first).toMatchObject({ done: false, found: [{ tx: REAL_LOSS.tx }] })
  expect(await readSwaps(network, 'x', { cursor: first.cursor })).toMatchObject({ done: true })
  const contractIds = [watch.swaps.Soroswap.id, watch.swaps.Aquarius.id]
  expect(asked).toMatchObject([
    { question: 'getEvents', startLedger: 5, filters: [{ contractIds }] },
    { question: 'getEvents', pagination: { cursor: first.cursor } },
  ])
  expect(asked[1]).not.toHaveProperty('startLedger')
})

it('says so when Horizon gives no answer, and invents no price and no minimum', async () => {
  const silent = new ReadOnlyNetwork(watch, horizon(null))
  await expect(readRates(silent, 'XLM', 0, 1, none())).rejects.toThrow('no prices')
  await expect(minimumOf(silent, swap())).rejects.toThrow('no transaction')
  // Another amount than the one that was swapped is not about this swap.
  expect(minimumIn(kept.transaction.envelope_xdr, swap(), { watch })).toBeNull()
  const full = Array.from({ length: 200 }, (_, i) => ({ timestamp: String(i * 300_000), avg: '1.5' }))
  const into = none()
  expect(await readRates(new ReadOnlyNetwork(watch, horizon(full)), 'XLM', 0, 1, into)).toBe(200 * 300_000)
  expect(into.XLM.get(3)).toBe(15_000_000n)
})
