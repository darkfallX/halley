import { readFile } from 'node:fs/promises'
import { Address, Keypair, MuxedAccount, Account, nativeToScVal, type xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { REAL_LOSS } from '@orbit/sdk'
import { AccountCheck, AskedTooMuch, NoSuchAccount, type Operation, ReadOnlyNetwork, type Watch, swapIn, whoIs } from '../src/index.ts'

const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
const NOW = Date.parse('2026-12-29T12:00:00Z')
const [me, other] = [Keypair.random().publicKey(), Keypair.random().publicKey()]
const pool = watch.contracts.soroswapPool.id
const coin = (code: 'USDC' | 'EURC' | 'XLM' | 'AQUA') =>
  code === 'XLM'
    ? { asset_type: 'native' }
    : { asset_type: 'credit_alphanum4', asset_code: code, asset_issuer: code === 'AQUA' ? other : watch.assets[code].issuer! }
const about = (more: object = {}) => ({
  paging_token: '1',
  created_at: '2026-12-28T10:02:00Z',
  transaction_hash: 'a'.repeat(64),
  source_account: me,
  ...more,
})
type Code = Parameters<typeof coin>[0]
const path = (from: Code, paid: string, to: Code, got: string, more: object = {}): Operation => {
  const source = Object.fromEntries(Object.entries(coin(from)).map(([key, value]) => [`source_${key}`, value]))
  const type = 'path_payment_strict_send'
  return { ...about(), type, from: me, source_amount: paid, amount: got, destination_min: '1.0000000', ...source, ...coin(to), ...more }
}
const word = (value: xdr.ScVal, type: string) => ({ type, value: value.toXDR('base64') })
const i128 = (n: bigint) => word(nativeToScVal(n, { type: 'i128' }), 'I128')
const call = (contract: string, name: string, args: object[], moves: [from: string, to: string, Code, amount: string][]): Operation =>
  ({
    ...about(),
    type: 'invoke_host_function',
    parameters: [word(new Address(contract).toScVal(), 'Address'), word(nativeToScVal(name, { type: 'symbol' }), 'Sym'), ...args],
    asset_balance_changes: moves.map(([from, to, code, amount]) => ({ type: 'transfer', from, to, amount, ...coin(code) })),
  }) as Operation

it('sees a swap in a payment that changes the coin, also when somebody else gets the money', () => {
  const swap = path('USDC', '100.0000000', 'EURC', '85.5000000', { to: other })
  expect(swapIn(swap, me, watch)).toMatchObject({
    place: "Stellar's own exchange",
    from: 'USDC',
    to: 'EURC',
    paid: '1000000000',
    got: '855000000',
    minimum: '10000000',
  })
  // The one who was paid swapped nothing.
  expect(swapIn(swap, other, watch)).toBeNull()
  expect(swapIn(path('USDC', '1.0000000', 'USDC', '1.0000001'), me, watch)).toBeNull()
  expect(swapIn(path('USDC', '1.0000000', 'AQUA', '9.0000000'), me, watch)).toBe('other')
  // A coin with the right name from somebody else is another coin.
  expect(swapIn(path('USDC', '1.0000000', 'EURC', '9.0000000', { asset_issuer: other }), me, watch)).toBe('other')
})

const LIMITS = [i128(1_000_000_000n), i128(990_000_000n)]
const both: Parameters<typeof call>[3] = [
  [me, pool, 'USDC', '100.0000000'],
  [pool, me, 'EURC', '80.0000000'],
]
it('sees a swap at an exchange by what the account has more and less of', () => {
  const { Soroswap } = watch.swaps
  const name = 'swap_exact_tokens_for_tokens'
  expect(swapIn(call(Soroswap.id, name, LIMITS, both), me, watch)).toMatchObject({
    place: 'Soroswap',
    paid: '1000000000',
    got: '800000000',
    minimum: '990000000',
  })
  // At an exchange that we do not know, we do not guess which number was the minimum.
  expect(swapIn(call(pool, 'swap_exact_in', LIMITS, both), me, watch)).toMatchObject({ place: 'another exchange', minimum: null })
  // A fee that comes back lowers what was paid.
  const back = call(Soroswap.id, name, [], [...both, [pool, me, 'USDC', '1.5000000']])
  expect(swapIn(back, me, watch)).toMatchObject({ paid: '985000000' })
  expect(swapIn(call(Soroswap.id, name, [], [both[0]!]), me, watch)).toBe('other')
  expect(swapIn(call(Soroswap.id, name, [], both), other, watch)).toBeNull()
})

it('never takes a loan for a bad swap', () => {
  // 100 dollars of something put up, 40 borrowed. From outside it looks like a swap that lost 60%.
  expect(swapIn(call(watch.contracts.blendPool.id, 'submit', [], both), me, watch)).toBeNull()
  expect(swapIn({ ...about(), type: 'payment' }, me, watch)).toBeNull()
})

it('understands an account, a customer number on it, a transaction, and a link to either', () => {
  const muxed = new MuxedAccount(new Account(me, '0'), '7').accountId()
  expect(whoIs(` ${me}\n`)).toEqual({ account: me })
  expect(whoIs(muxed)).toEqual({ account: me })
  expect(whoIs(REAL_LOSS.tx.toUpperCase())).toEqual({ tx: REAL_LOSS.tx })
  expect(whoIs(`https://stellar.expert/explorer/public/tx/${REAL_LOSS.tx}`)).toEqual({ tx: REAL_LOSS.tx })
  expect(whoIs(`https://stellar.expert/explorer/public/account/${me}?filter=x`)).toEqual({ account: me })
  for (const wrong of ['', 'hello', pool, `${me.slice(0, -1)}${me.endsWith('A') ? 'B' : 'A'}`, Keypair.random().secret()])
    expect(whoIs(wrong), wrong.slice(0, 1)).toBeNull()
})

type Rows = Record<string, unknown>[]
/** Horizon, with one price all the time: a euro is $1.10 and XLM ten cents. */
function horizon(pages: (Operation[] | number)[], priced = (_url: URL): Rows | number | null => null) {
  const asked: URL[] = []
  const fetcher = (async (text: string) => {
    const url = new URL(text)
    asked.push(url)
    const page = url.pathname === '/trade_aggregations' ? (priced(url) ?? prices(url)) : (pages.shift() ?? [])
    return typeof page === 'number'
      ? new Response('no', { status: page })
      : new Response(JSON.stringify({ _embedded: { records: page } }), { status: 200 })
  }) as typeof fetch
  const of = (path: string) => asked.filter(u => u.pathname.includes(path))
  return { network: new ReadOnlyNetwork(watch, fetcher, 0), prices: () => of('trade_agg'), reads: () => of('operations') }
}
const prices = (url: URL): Rows => {
  const [from, to] = ['start_time', 'end_time'].map(k => Number(url.searchParams.get(k)))
  const avg = url.searchParams.get('base_asset_type') === 'native' ? '0.1000000' : '1.1000000'
  return Array.from({ length: Math.ceil((to! - from!) / 300_000) }, (_, i) => ({ timestamp: `${from! + i * 300_000}`, avg }))
}

it('puts each swap next to its price, and adds up what was lost', async () => {
  const { network, prices, reads } = horizon([
    [
      path('EURC', '100.0000000', 'USDC', '109.9000000'),
      path('EURC', '100.0000000', 'USDC', '99.0000000'),
      path('USDC', '10.0000000', 'XLM', '80.0000000'),
      path('USDC', '10.0000000', 'AQUA', '80.0000000'),
      { ...about(), type: 'payment' },
    ],
  ])
  const seen = await new AccountCheck(network).look({ account: me }, NOW)
  expect(seen).toMatchObject({
    account: me,
    stopped: 'start',
    since: '2026-09-30T12:00:00.000Z',
    checked: 3,
    // 109.90 and 99 dollars, and 80 XLM of ten cents.
    worth: '2169000000',
    notChecked: { notFollowed: 1, noPrice: 0 },
    lost: 2,
    lostInAll: '130000000',
  })
  expect(seen.worst.map(s => [s.lost, s.lossBps])).toEqual([
    ['110000000', 1_000],
    ['20000000', 2_000],
  ])
  expect(seen.latest).toHaveLength(3)
  expect([reads().length, prices().length]).toEqual([1, 2])
})

it("does not let a swap on Stellar's own exchange set the price it is held against", async () => {
  // A payment big enough to push the price down to what it paid itself, for five minutes.
  const slot = Math.floor(Date.parse('2026-12-28T10:02:00Z') / 300_000) * 300_000
  const pushed = (url: URL) => prices(url).map(row => (Number(row.timestamp) === slot ? { ...row, avg: '0.9900000' } : row))
  const look = (op: Operation) => new AccountCheck(horizon([[op]], pushed).network).look({ account: me }, NOW)
  expect((await look(path('EURC', '100.0000000', 'USDC', '99.0000000'))).lost).toBe(1)
  // Elsewhere the price of those minutes counts like the others, and the lowest is used.
  const [gave, got]: typeof both = [
    [me, pool, 'EURC', '100.0000000'],
    [pool, me, 'USDC', '99.0000000'],
  ]
  expect((await look(call(watch.swaps.Soroswap.id, 'swap', [], [gave!, got!]))).lost).toBe(0)
})

it('finds the account behind a swap, and does not say which it is', async () => {
  const op = { ...path('EURC', '100.0000000', 'USDC', '99.0000000'), source_account: other }
  const { network, reads } = horizon([[op], [op]])
  const seen = await new AccountCheck(network).look({ tx: REAL_LOSS.tx }, NOW)
  expect(seen).toMatchObject({ account: null, lost: 1 })
  expect(JSON.stringify(seen)).not.toContain(me)
  expect(reads().map(u => u.pathname)).toEqual([`/transactions/${REAL_LOSS.tx}/operations`, `/accounts/${me}/operations`])
  const none = horizon([[{ ...about(), type: 'payment' } as Operation]])
  await expect(new AccountCheck(none.network).look({ tx: REAL_LOSS.tx }, NOW)).rejects.toThrow(NoSuchAccount)
})

const full = (at: (i: number) => number) =>
  Array.from({ length: 200 }, (_, i) => ({ ...path('EURC', '1.0000000', 'USDC', '1.1000000'), created_at: new Date(at(i)).toISOString() }))
it('says how far back it read, and why it stopped', async () => {
  const HOUR = 3_600_000
  const busy = await new AccountCheck(horizon(Array.from({ length: 9 }, () => full(i => NOW - HOUR - i * 1_000))).network).look(
    { account: me },
    NOW,
  )
  expect(busy).toMatchObject({ stopped: 'much', checked: 1_000 })
  const old = await new AccountCheck(horizon([full(i => NOW - HOUR - i * 24 * HOUR)]).network, 400).look({ account: me }, NOW)
  expect(old).toMatchObject({ stopped: 'days', checked: 90 })
  // With few questions left, it goes back as far as it can and says so.
  const short = await new AccountCheck(horizon([full(i => NOW - HOUR - i * 24 * HOUR)]).network, 20).look({ account: me }, NOW)
  expect(short.stopped).toBe('much')
  expect(short.checked).toBeGreaterThan(5)
  expect(short.checked).toBeLessThan(11)
  expect(Date.parse(short.since)).toBe(Date.parse(short.latest.at(-1)!.at))
})

it('asks for no more prices than it may, and for none of them twice', async () => {
  const old = () => full(i => NOW - 3 * 86_400_000 - i * 1_000)
  const { network, prices } = horizon([old(), [], old(), []])
  const accounts = new AccountCheck(network)
  await accounts.look({ account: me }, NOW)
  const first = prices().length
  await accounts.look({ account: me }, NOW)
  expect(prices()).toHaveLength(first)
  const spent = new AccountCheck(horizon([old(), []]).network, 0)
  await expect(spent.look({ account: me }, NOW)).rejects.toThrow(AskedTooMuch)
})

it('says that it could not find out, and never that all is well', async () => {
  const down = (page: number) => new AccountCheck(horizon([page, page, page]).network).look({ account: me }, NOW)
  await expect(down(503)).rejects.toThrow('answered 503')
  await expect(down(404)).rejects.toThrow(NoSuchAccount)
  const noPrices = horizon([[path('EURC', '1.0000000', 'USDC', '1.1000000')]], () => 503)
  await expect(new AccountCheck(noPrices.network).look({ account: me }, NOW)).rejects.toThrow('answered 503')
  // One bad moment is not the end.
  let failed = false
  const moment = horizon([503, [path('EURC', '1.0000000', 'USDC', '1.1000000')]], () => (failed ? null : ((failed = true), 503)))
  expect(await new AccountCheck(moment.network).look({ account: me }, NOW)).toMatchObject({ checked: 1 })
  // An account that swapped, in minutes without a price.
  const quiet = await new AccountCheck(horizon([[path('EURC', '1.0000000', 'USDC', '1.1000000')]], () => []).network).look(
    { account: me },
    NOW,
  )
  expect(quiet).toMatchObject({ checked: 0, notChecked: { noPrice: 1 } })
})

it('reads the older prices by itself, the newest first, and leaves room for visitors', async () => {
  const { network, prices } = horizon([])
  const accounts = new AccountCheck(network, 45)
  const before = accounts.missing().length
  accounts.start(0)
  await expect.poll(() => prices().length).toBe(5)
  await new Promise(done => setTimeout(done, 50))
  accounts.stop()
  expect(prices()).toHaveLength(5)
  expect(accounts.missing()).toHaveLength(before - 5)
  const starts = prices().map(u => Number(u.searchParams.get('start_time')))
  expect(starts).toEqual(starts.toSorted((a, b) => b - a))
})
