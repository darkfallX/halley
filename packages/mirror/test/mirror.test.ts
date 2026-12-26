import { readFile, readdir } from 'node:fs/promises'
import { Keypair, TransactionBuilder, nativeToScVal, scValToNative, xdr, Address } from '@stellar/stellar-sdk'
import { beforeEach, expect, it } from 'vitest'
import { constantProductIn } from '@orbit/domain'
import { NoAnswer } from '@orbit/market'
import type { MaySend } from '@orbit/sdk'
import {
  NO_NEWS,
  type News,
  ReadOnlyNetwork,
  agree,
  capacity,
  confirm,
  couldTell,
  follow,
  ledgersOf,
  maySend,
  observe,
  pegOf,
  type Coin,
  type Reading,
  type Watch,
} from '../src/index.ts'

const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
const NOW = Date.UTC(2026, 11, 23, 13)
const now = NOW / 1000
const E14 = 10n ** 14n

type Provider = { up: boolean; age: number; passphrase: string /** Its newest, if not everyone's. */; ledger?: number }
/** A small pretend network. Each test changes only what it is about. */
let world: ReturnType<typeof fresh>
let requests: { url: string; method: string; question?: string }[]
const fresh = () => ({
  ledger: 1_000,
  rpc: Object.fromEntries(watch.rpc.map(u => [u, { up: true, age: 5, passphrase: watch.passphrase } as Provider])),
  horizon: { up: true, ledger: 1_000, age: 5 },
  reflector: { USDC: E14, EURC: (E14 * 107n) / 100n, XLM: E14 / 10n } as Record<string, bigint>,
  redstone: { USDC: 100_000_000n, EURC: 107_000_000n, XLM: 10_000_000n } as Record<string, bigint>,
  priceAge: 60,
  kraken: { USDC: ['1.0000', '1.0000'], EURC: ['1.0700', '1.0700'], XLM: ['0.1', '0.1'] } as Record<string, [string, string] | null>,
  bitstamp: { USDC: '1.00', XLM: '0.10' } as Record<string, string | null>,
  /** By market, such as EURC-USDC. */
  coinbase: {} as Record<string, string>,
  /** What one coin fetches on the Stellar DEX, by direction. */
  dex: { 'USDC>EURC': 0.93, 'EURC>XLM': 10.7, 'XLM>USDC': 0.1, 'EURC>USDC': 1.07 } as Record<string, number>,
  dexPath: {} as Record<string, string[]>,
  /** Several ways at once, by direction: what each brings for this amount. It stands in for the three around it. */
  books: {} as Record<string, (n: number) => [via: string[], got: number][]>,
  soroswap: 0.93,
  /** The Soroswap pool's coins, [USDC, EURC], and an error it could be hiding. */
  pool: [8_000n * 10_000_000n, 7_476n * 10_000_000n],
  poolLie: 0n,
  /** Aquarius's pool, in the order of its coins, and whether its trading is switched off. */
  aquarius: { held: [260_000n * 10_000_000n, 243_000n * 10_000_000n], off: false, lie: 0n, coins: ['USDC', 'EURC'] as Coin[] },
  dexDepth: Infinity,
  turnAway: 0,
  atOnce: 0,
  mostAtOnce: 0,
  blend: { status: 1, cash: 10n ** 15n },
  /** What a simulation says instead of an answer, and the contract whose data is archived. */
  trouble: null as string | null,
  archived: null as string | null,
  /** What Horizon gets wrong in every offer. */
  muddle: {} as Record<string, string>,
  code: {} as Record<string, string>,
  /** The one question about code gets no answer, while all the others do. */
  codeSilent: false,
})
const coinOf = (contract: string) => Object.entries(watch.assets).find(([, a]) => a.contract === contract)![0]

const pretend: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const body = init?.body ? JSON.parse(String(init.body)) : null
  requests.push({ url: url.href, method: init?.method ?? 'GET', question: body?.method })
  expect(init?.redirect).toBe('error')
  const reply = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { date: new Date(NOW).toUTCString() } })
  const rpc = world.rpc[url.href.replace(/\/$/, '')]
  if (rpc) {
    if (!rpc.up) throw new Error('connection refused')
    world.mostAtOnce = Math.max(world.mostAtOnce, ++world.atOnce)
    await new Promise(done => setTimeout(done, 0))
    world.atOnce--
    if (body.method === 'simulateTransaction' && world.turnAway-- > 0)
      return reply({ jsonrpc: '2.0', id: 1, error: { message: 'preflight queue full; retry later' } })
    const result = await answer(body.method, body.params, rpc)
    return reply({ jsonrpc: '2.0', id: 1, result })
  }
  if (url.host === 'api.kraken.com') {
    const coin = url.searchParams.get('pair')!.slice(0, -3)
    const p = world.kraken[coin]
    return p ? reply({ error: [], result: { [coin === 'XLM' ? 'XXLMZUSD' : `${coin}USD`]: { b: [p[0]], a: [p[1]] } } }) : reply({}, 503)
  }
  if (url.host === 'www.bitstamp.net') {
    const p = world.bitstamp[url.pathname.split('/')[4]!.slice(0, -3).toUpperCase()]
    return p ? reply({ timestamp: String(now), bid: p, ask: p }) : reply([{ pair: 'BTC/USD', bid: '47227', ask: '47228' }])
  }
  if (url.host === 'api.exchange.coinbase.com') {
    const p = world.coinbase[url.pathname.split('/')[2]!]
    return p ? reply({ bid: p, ask: p, time: new Date(NOW).toISOString() }) : reply({}, 503)
  }
  if (!world.horizon.up) return reply({}, 503)
  if (url.pathname === '/') {
    const closed = new Date((now - world.horizon.age) * 1_000).toISOString()
    return reply({
      network_passphrase: watch.passphrase,
      history_latest_ledger: world.horizon.ledger,
      history_latest_ledger_closed_at: closed,
    })
  }
  if (url.pathname.startsWith('/accounts/'))
    return reply({ flags: { auth_required: false, auth_revocable: true, auth_immutable: false, auth_clawback_enabled: false } })
  const [from, to] = [
    url.searchParams.get('source_asset_code') ?? 'XLM',
    url.searchParams.get('destination_assets')!.split(':')[0]!.replace('native', 'XLM'),
  ]
  const sent = url.searchParams.get('source_amount')!
  const rate = world.dex[`${from}>${to}`]
  const one = (n: number): [string[], number][] => (rate && n <= world.dexDepth ? [[world.dexPath[`${from}>${to}`] ?? [], n * rate]] : [])
  const out = to === 'XLM' ? {} : { destination_asset_code: to, destination_asset_issuer: watch.assets[to as 'USDC'].issuer }
  const coin = (c: string) => (c === 'XLM' ? {} : { asset_code: c, asset_issuer: watch.assets[c as 'USDC']?.issuer ?? 'GSOMEONE' })
  return reply({
    _embedded: {
      records: (world.books[`${from}>${to}`] ?? one)(Number(sent)).map(([via, got]) => ({
        source_amount: sent,
        destination_amount: got.toFixed(7),
        path: via.map(coin),
        ...(from === 'XLM' ? {} : { source_asset_code: from, source_asset_issuer: watch.assets[from as 'USDC'].issuer }),
        ...out,
        ...world.muddle,
      })),
    },
  })
}

async function answer(question: string, params: any, rpc: Provider) {
  if (question === 'getNetwork') return { passphrase: rpc.passphrase }
  if (question === 'getHealth') return { latestLedger: world.ledger, oldestLedger: 100, latestLedgerCloseTime: String(now - rpc.age) }
  if (question === 'getLedgerEntries' && world.codeSilent) return null
  if (question === 'getLedgerEntries') {
    return {
      latestLedger: rpc.ledger ?? world.ledger,
      entries: params.keys.flatMap((key: string) => {
        const contract = Address.fromScAddress((xdr.LedgerKey.fromXDR(key, 'base64') as any).contractData.contract).toString()
        if (world.code[contract] === 'none') return []
        const known = Object.values(watch.contracts).find(c => c.id === contract)
        const executable = xdr.ContractExecutable.fromXDR('00000000' + (world.code[contract] ?? known?.code ?? '00'.repeat(32)), 'hex')
        const val = xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null }))
        const data = new xdr.ContractDataEntry({
          ext: xdr.ExtensionPoint.fromXDR('00000000', 'hex'),
          contract: new Address(contract).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent,
          val,
        } as any)
        return { key, xdr: xdr.LedgerEntryData.contractData(data).toXDR('base64') }
      }),
    }
  }
  const tx = TransactionBuilder.fromXDR(params.transaction, watch.passphrase) as any
  expect(tx.signatures).toHaveLength(0)
  const invoke = tx.operations[0].func.invokeContract
  const [contract, method] = [Address.fromScAddress(invoke.contractAddress).toString(), String(invoke.functionName)]
  const args = invoke.args.map(scValToNative)
  if (world.trouble) return { error: world.trouble }
  const stamp = BigInt(now - world.priceAge)
  const value = (() => {
    if (contract === watch.contracts.reflector.id) return { price: world.reflector[args[0][1]], timestamp: stamp }
    if (contract === watch.contracts.redstone.id) return { price: world.redstone[coinOf(args[0][1])], timestamp: stamp }
    if (contract === watch.contracts.aquariusEurcPool.id || contract === watch.contracts.aquariusXlmPool.id) {
      const { held, off, lie, coins } = world.aquarius
      if (method === 'get_tokens') return coins.map(c => new Address(watch.assets[c].contract))
      if (method === 'get_is_killed_swap') return off
      if (method === 'get_fee_fraction') return 30
      if (method === 'get_reserves') return held
      const [into, out, amount] = args as [number, number, bigint]
      if (method === 'estimate_swap_strict_receive') return constantProductIn(amount, held[into]!, held[out]!)
      const kept = amount - (amount * 30n + 9_999n) / 10_000n
      return (kept * held[out]!) / (held[into]! + kept) - lie
    }
    if (method === 'get_reserves') return world.pool
    if (method === 'token_0') return new Address(watch.assets.USDC.contract)
    if (method === 'router_get_amounts_out' && world.soroswap === 0) {
      const kept = args[0] - (args[0] * 3n + 999n) / 1000n
      return [args[0], (kept * world.pool[1]!) / (world.pool[0]! + kept) - world.poolLie]
    }
    if (method === 'router_get_amounts_out') return [args[0], BigInt(Math.floor(Number(args[0]) * world.soroswap))]
    if (method === 'get_config') return { status: world.blend.status }
    if (method === 'get_reserve')
      return { config: { enabled: true, supply_cap: 10n ** 16n }, data: { b_rate: 1_163_397_152_398n, b_supply: 10n ** 13n } }
    if (method === 'balance') return world.blend.cash
    return null
  })()
  if (value === null) return { latestLedger: world.ledger, error: 'HostError: Error(Contract, #1)' }
  const preamble = contract === world.archived ? { restorePreamble: { minResourceFee: '1', transactionData: '' } } : {}
  return { latestLedger: world.ledger, results: [{ xdr: native(value).toXDR('base64') }], ...preamble }
}
/** Amounts are i128 on Stellar, and everything else keeps its obvious type. */
function native(v: any): xdr.ScVal {
  if (v instanceof Address) return v.toScVal()
  if (Array.isArray(v)) return xdr.ScVal.scvVec(v.map(native))
  if (typeof v === 'bigint') return nativeToScVal(v, { type: 'i128' })
  if (typeof v === 'number') return xdr.ScVal.scvU32(v)
  if (typeof v === 'object')
    return xdr.ScVal.scvMap(
      Object.keys(v)
        .sort()
        .map(k => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: native(v[k]) })),
    )
  return nativeToScVal(v)
}

beforeEach(() => {
  world = fresh()
  requests = []
})
const network = () => new ReadOnlyNetwork({ ...watch, amounts: ['1', '100'] }, pretend, 1)
const look = async () => {
  const seen = await observe(network(), undefined, NOW)
  return { seen, lap: (route: string) => seen.laps.find(l => l.route === route)! }
}

it('sees a healthy network, and shows which sources it used', async () => {
  const { seen } = await look()
  expect(seen.problems).toEqual([])
  expect(seen.laps.map(l => l.state)).toEqual(Array(8).fill('healthy'))
  expect(seen.prices.EURC!.used.map(u => u.source).sort()).toEqual(['Kraken', 'RedStone', 'Reflector'])
  expect(seen.prices.EURC!.rejected.map(r => r.source)).toEqual(['Chainlink', 'Coinbase'])
  expect(seen.changedCode).toEqual([])
  expect(seen.issuers).toEqual({
    USDC: { mustApproveHolders: false, canFreeze: true, canTakeBack: false },
    EURC: { mustApproveHolders: false, canFreeze: true, canTakeBack: false },
  })
  expect(seen.inputs.length).toBeGreaterThan(20)
})

// --- It cannot send ---

it('asks only read-only questions, with nothing signed', async () => {
  await observe(network(), undefined, NOW)
  await follow(network(), { url: watch.rpc[0]!, ledger: 1_000, ledgerAge: 1, oldest: 100 }, 990).catch(() => {})
  for (const r of requests) {
    if (r.method === 'POST')
      expect(['getHealth', 'getNetwork', 'getLedgerEntries', 'simulateTransaction', 'getEvents']).toContain(r.question)
    else expect(r.method).toBe('GET')
  }
})

it('refuses to send even a perfectly good signed transaction', async () => {
  const net = network()
  for (const question of ['sendTransaction', 'SENDTRANSACTION', 'constructor', '__proto__'])
    await expect(net.ask(watch.rpc[0]!, question as never, { transaction: 'AAAA' })).rejects.toThrow('not a read-only question')
  await expect(net.ask('https://evil.example', 'getHealth')).rejects.toThrow('not an approved provider')
  for (const url of [
    'https://evil.example/',
    'http://horizon.stellar.org/',
    'https://horizon.stellar.org.evil.example/',
    'https://friendbot.stellar.org/',
  ])
    expect(() => net.get(url)).toThrow('not an approved source')
  expect(requests).toEqual([])
})

it('has no way to sign: the package never loads keys, wallets or the sending code', async () => {
  const source = async (name: string) =>
    (await Promise.all((await readdir(`packages/${name}/src`)).map(f => readFile(`packages/${name}/src/${f}`, 'utf8')))).join('\n')
  const [text, market] = [await source('mirror'), await source('market')]
  expect([...new Set([...market.matchAll(/from '([^.'][^']*)'/g)].map(m => m[1]))].sort()).toEqual(['@orbit/domain', '@orbit/sdk'])
  expect([...new Set([...text.matchAll(/from '([^.'][^']*)'/g)].map(m => m[1]))].sort()).toEqual([
    '@orbit/domain',
    '@orbit/market',
    '@orbit/sdk',
    '@stellar/stellar-sdk',
  ])
  const used = [...text.matchAll(/import (?:type )?\{([^}]*)\} from '@stellar\/stellar-sdk'/g)].flatMap(m =>
    m[1]!.split(',').map(s => s.trim()),
  )
  expect([...new Set(used)].sort()).toEqual(['Account', 'Address', 'Contract', 'StrKey', 'TransactionBuilder', 'scValToNative', 'xdr'])
  expect(text).not.toMatch(/\.sign\(|import\(|require\(/)
  const { dependencies } = JSON.parse(await readFile('packages/mirror/package.json', 'utf8'))
  expect(Object.keys(dependencies).sort()).toEqual(['@orbit/domain', '@orbit/market', '@orbit/sdk', '@stellar/stellar-sdk'])
  expect(Keypair).toBeDefined() // the library has one, and the package above does not take it
})

// --- Prices ---

const r = (source: string, usd: number): Reading => ({ source, usd: BigInt(Math.round(usd * 1e6)) * 10n ** 8n, at: now })

it('never settles a price from one source, or from sources that disagree', () => {
  expect(agree([r('a', 1)], [], 150).usd).toBeNull()
  expect(agree([r('a', 1), r('b', 1.01)], [], 150).usd).toBe(r('', 1.005).usd)
  expect(agree([r('a', 1), r('b', 1.02)], [], 150).usd).toBeNull()
  expect(agree([r('a', 1), r('b', 1), r('c', 2), r('d', 2)], [], 150).usd).toBeNull()
  expect(agree([r('a', 1), r('b', 1.5), r('c', 2)], [], 150).usd).toBeNull()
  expect(() => agree([r('a', 1), r('a', 1)], [], 150)).toThrow('once')
})

it('one source showing the February price is outvoted and named', async () => {
  world.reflector.EURC = (E14 * 10_673n) / 100n
  const { seen } = await look()
  expect(Number(seen.prices.EURC!.usd) / 1e14).toBeCloseTo(1.07)
  expect(seen.prices.EURC!.rejected).toContainEqual({ source: 'Reflector', why: 'too far from the others' })
  expect(seen.laps.every(l => l.state === 'healthy')).toBe(true)
})

it('old prices are not used, and with too few left the answer is unknown, not bad', async () => {
  world.priceAge = 2 * 3600
  world.kraken.EURC = null
  const { seen, lap } = await look()
  expect(seen.prices.EURC!.usd).toBeNull()
  expect(lap('R03')).toMatchObject({ state: 'unknown', returned: null, why: 'no agreed price for USDC in EURC' })
  expect(lap('R03').stops[0]!.fault).toBe('prices')
  expect(lap('R04').state).toBe('healthy') // the same coin back needs no price
})

it('still knows what EURC is worth when two companies are silent, and does not take USDC for a dollar', async () => {
  world.kraken.EURC = null
  world.redstone.EURC = 0n
  const price = async () => (await look()).seen.prices.EURC!
  expect((await price()).usd).toBeNull()
  world.coinbase['EURC-USDC'] = '1.0700'
  expect((await price()).used.map(u => u.source).sort()).toEqual(['Coinbase', 'Reflector'])

  // USDC falls to 90 cents, so the same euro costs more of it.
  Object.assign(world.reflector, { USDC: (E14 * 9n) / 10n })
  Object.assign(world.redstone, { USDC: 90_000_000n })
  Object.assign(world.kraken, { USDC: ['0.9000', '0.9000'] })
  world.bitstamp.USDC = '0.90'
  expect((await price()).usd).toBeNull()
  world.coinbase['EURC-USDC'] = '1.1889'
  expect(Number((await price()).usd) / 1e14).toBeCloseTo(1.07, 3)
})

it('does not mistake the price of Bitcoin for the price of a dollar', async () => {
  world.bitstamp.USDC = null
  expect((await look()).seen.prices.USDC!.rejected).toContainEqual({ source: 'Bitstamp', why: 'it answered about a different market' })
})

// --- Places ---

it('names the place where the money would be lost', async () => {
  world.soroswap = 0.8
  const { lap } = await look()
  expect(lap('R03')).toMatchObject({ state: 'unsafe_under_policy', stoppedAt: 'Soroswap USDC/EURC pool', returned: null })
  expect(lap('R03').stops).toHaveLength(1)
  expect(lap('R02').state).toBe('healthy')
})

it('distrusts an offer that is far too good', async () => {
  world.dex['EURC>USDC'] = 1.5
  const { lap } = await look()
  expect(lap('R03')).toMatchObject({ state: 'unsafe_under_policy', stoppedAt: 'Stellar DEX' })
  expect(lap('R03').why).toContain('suspicious')
})

it('tells a market with no offers apart from our own lost connection', async () => {
  delete world.dex['EURC>USDC']
  expect((await look()).lap('R03')).toMatchObject({ state: 'unavailable', why: 'nobody is offering this trade' })
  world.horizon.up = false
  const { seen, lap } = await look()
  expect(lap('R03')).toMatchObject({ state: 'unknown' })
  expect(lap('R03').stops.at(-1)!.fault).toBe('ours')
  expect(lap('R04').state).toBe('healthy')
  expect(seen.problems[0]).toContain('Horizon')
})

it('takes only a "no" that a contract itself gave as a "no"', async () => {
  world.trouble = 'HostError: Error(Contract, #503)\n\nEvent log (newest first):\n   0: ...'
  expect((await look()).lap('R04')).toMatchObject({ state: 'unavailable', stoppedAt: 'Blend', why: 'Error(Contract, #503)' })
  for (const trouble of [
    'could not get latest ledger: database is locked',
    'context canceled',
    'HostError: Error(Budget, ExceededLimit)',
    'HostError: Error(Storage, MissingValue)\n\nEvent log (newest first):\n   0: [Diagnostic Event] Error(Contract, #1)',
  ]) {
    world.trouble = trouble
    const { seen, lap } = await look()
    expect(lap('R04'), trouble).toMatchObject({ state: 'unknown', reason: 'no_answer' })
    expect(lap('R04').why).toContain(trouble.split('\n')[0])
    expect(couldTell(seen)).toBe(false)
  }
})

it('goes on when data is archived, because Stellar brings it back by itself, and says so', async () => {
  world.archived = watch.contracts.blendPool.id
  const { seen, lap } = await look()
  expect(lap('R04')).toMatchObject({ state: 'healthy' })
  expect(seen.archived).toEqual(['blendPool'])
})

it('does not take an answer about another amount or another coin for an answer', async () => {
  for (const muddle of [
    { source_amount: '1000.0000000' },
    { source_asset_issuer: 'GSOMEONE' },
    { destination_asset_issuer: 'GSOMEONE' },
    { destination_asset_code: 'EURX' },
  ]) {
    world.muddle = muddle
    const about = JSON.stringify(muddle)
    expect((await look()).lap('R02'), about).toMatchObject({ state: 'unknown', why: 'Horizon answered about something else' })
  }
})

it('may come back through a market, but never repeats a trade in the same direction at the first price', async () => {
  world.dexPath['EURC>XLM'] = ['USDC'] // EURC > USDC > XLM: the way back
  expect((await look()).lap('R02')).toMatchObject({ state: 'healthy', returned: '9951000' })
  // Out by way of XLM, so the way on repeats USDC > XLM. One EURC brings 10.7 XLM, and the next one 10.6.
  world.dexPath['USDC>EURC'] = ['XLM']
  world.books['EURC>XLM'] = n => [[['USDC'], n < 1 ? n * 10.7 : 0.93 * 10.7 + (n - 0.93) * 10.6]]
  const { lap } = await look()
  expect(lap('R02')).toMatchObject({ state: 'healthy' })
  expect(lap('R02').stops[1]).toMatchObject({ via: ['USDC'], received: '98580000' }) // 0.93 x 10.6, not x 10.7
})

it('says "cannot tell" when the only way repeats a trade, and nobody quotes a second one', async () => {
  world.dexPath['USDC>EURC'] = ['XLM']
  world.dexPath['EURC>XLM'] = ['USDC']
  world.dexDepth = 1.5 // enough for one trade of 0.93 EURC, not for two
  expect((await look()).lap('R02')).toMatchObject({ state: 'unknown', reason: 'no_answer', stoppedAt: 'Stellar DEX' })
})

/**
 * What the exchange offered on 25 December 2026 at 13:26 UTC, worked out from the public record of trades. Then a small
 * amount went out best by way of XLM and another euro coin. Only the direct price from USDC to EURC is our estimate.
 */
function christmas() {
  for (const [coin, usd] of [
    ['USDC', 99_969n],
    ['EURC', 106_944n],
    ['XLM', 11_829n],
  ] as const) {
    world.reflector[coin] = usd * 10n ** 9n
    world.redstone[coin] = usd * 1_000n
    world.kraken[coin] = null
    world.bitstamp[coin] = null
  }
  const [xlmPerUsdc, eurcPerXlm, usdcPerEurc] = [29.0502335 / 3.4348299, 3.2216781 / 29.045574, 1.0661617]
  world.books = {
    'USDC>EURC': n => [[[], n / 1.067], ...(n <= 12 ? [[['XLM', 'EURMTL'], n * xlmPerUsdc * eurcPerXlm] as [string[], number]] : [])],
    // The small pool of EURC and XLM, and the way back through USDC.
    'EURC>XLM': n => [
      [[], (0.997 * n * 3285.7861) / (365.6154 + 0.997 * n)],
      [['USDC'], n * usdcPerEurc * xlmPerUsdc],
    ],
    'XLM>USDC': n => [[[], n * 0.1182]],
  }
}

it('gets ten dollars home on 25 December at 13:26 UTC, when we once said that it would not', async () => {
  christmas()
  const { laps } = await observe(new ReadOnlyNetwork(watch, pretend, 1), ['R02'], NOW)
  expect(laps.map(l => [l.amount, l.state])).toEqual(watch.amounts.map(a => [`${a}0000000`, 'healthy']))
  expect(laps[1]!.stops.map(s => s.via)).toEqual([['XLM', 'EURMTL'], ['USDC'], []])
  expect(Number(laps[1]!.returned) / 1e7).toBeCloseTo(9.998, 2)
})

it('reads the state of the Blend pool', async () => {
  world.blend.status = 3
  expect((await look()).lap('R04')).toMatchObject({ state: 'degraded', returned: '9999998' })
  world.blend.status = 4
  expect((await look()).lap('R04')).toMatchObject({ state: 'unavailable', stoppedAt: 'Blend' })
  world.blend = { status: 1, cash: 10_000_000n - 1n }
  expect((await look()).lap('R04')).toMatchObject({ state: 'unavailable' })
})

it('says so when a contract starts running different code', async () => {
  world.code[watch.contracts.blendPool.id] = 'ab'.repeat(32)
  expect((await look()).seen.changedCode).toEqual(['blendPool'])
  // No code found is another thing: we cannot say that it changed, only that we did not see it.
  world.code[watch.contracts.blendPool.id] = 'none'
  const { seen } = await look()
  expect([seen.changedCode, seen.problems]).toEqual([[], ['contract code: none found for blendPool']])
})

it('goes by nothing that code we have not checked says', async () => {
  const why = 'its code has changed, and we have not checked the new code'
  const change = (...names: (keyof Watch['contracts'])[]) =>
    void (world.code = Object.fromEntries(names.map(n => [watch.contracts[n].id, 'ab'.repeat(32)])))
  change('blendPool')
  let { lap, seen } = await look()
  expect(lap('R04')).toMatchObject({ state: 'unknown', reason: 'no_answer', stoppedAt: 'Blend', why })
  expect([lap('R02').state, lap('R03').state]).toEqual(['healthy', 'healthy'])
  change('soroswapPool', 'reflector')
  ;({ lap, seen } = await look())
  expect(lap('R03')).toMatchObject({ state: 'unknown', stoppedAt: 'Soroswap USDC/EURC pool', why })
  // The other sources still agree on every price.
  expect([lap('R02').state, lap('R04').state]).toEqual(['healthy', 'healthy'])
  for (const coin of ['USDC', 'EURC', 'XLM']) expect(seen.prices[coin]!.rejected).toContainEqual({ source: 'Reflector', why })
  const size = await capacity(network(), 'USDC', 'EURC', { amount: 10n ** 9n }, undefined, NOW)
  expect(size.candidates.find(c => c.id === 'soroswap')).toMatchObject({ largestPassing: null, asked: { verdict: 'unknown', why } })
  expect(size.problems).toEqual([`Soroswap: ${why}`])
})

it('asks Aquarius, and takes its off switch for a "no" and changed code for "cannot tell"', async () => {
  const { lap } = await look()
  expect(lap('R11')).toMatchObject({ state: 'healthy', returned: '9970345' })
  const ask = async (from: Coin, to: Coin) => {
    const report = await capacity(network(), from, to, { amount: 1_000_0000000n }, undefined, NOW)
    return { report, pool: report.candidates.find(c => c.id === 'aquarius')! }
  }
  // It still gives quotes while its trading is switched off.
  world.aquarius.off = true
  expect((await look()).lap('R11')).toMatchObject({
    state: 'unavailable',
    stoppedAt: 'Aquarius USDC/EURC pool',
    reason: 'frozen',
    why: 'trading in this pool is switched off',
  })
  const off = await ask('EURC', 'USDC')
  expect(off.pool).toMatchObject({ largestPassing: null, asked: { verdict: 'fail', reason: 'frozen' } })
  expect(off.report.problems.join()).not.toContain('Aquarius')
  world = fresh()
  world.code[watch.contracts.aquariusEurcPool.id] = 'ab'.repeat(32)
  const why = 'its code has changed, and we have not checked the new code'
  const { seen, lap: changed } = await look()
  expect(changed('R11')).toMatchObject({ state: 'unknown', reason: 'no_answer', why })
  expect([changed('R02').state, changed('R03').state, seen.changedCode]).toEqual(['healthy', 'healthy', ['aquariusEurcPool']])
  expect((await ask('USDC', 'EURC')).pool.asked).toMatchObject({ verdict: 'unknown', why })
  world = fresh()
  for (const coins of [
    ['XLM', 'EURC'],
    ['USDC', 'XLM'],
  ] satisfies Coin[][]) {
    world.aquarius.coins = coins
    expect((await look()).lap('R11')).toMatchObject({ state: 'unknown', why: 'the pool holds other coins' })
  }
})

it("finds the exact limit of Aquarius's pools, in both directions, by their own quotes", async () => {
  const ask = async (from: Coin, to: Coin) =>
    (await capacity(network(), from, to, { amount: 1_000_0000000n, receive: 100_0000000n }, undefined, NOW)).candidates.find(
      c => c.id === 'aquarius',
    )
  for (const [from, to] of [
    ['USDC', 'EURC'],
    ['EURC', 'USDC'],
  ] as const) {
    const pool = await ask(from, to)
    expect(pool, from).toMatchObject({ name: 'Aquarius USDC/EURC pool', certainty: 'exact', asked: { verdict: 'pass' } })
    expect(pool!.toReceive, from).toMatchObject({ verdict: 'pass' })
    expect(pool!.checks.map(c => c.match)).toEqual([true, true, true])
  }
  world.aquarius.lie = 1n
  expect(await ask('USDC', 'EURC')).toMatchObject({ certainty: 'sampled' })
  world.aquarius = { held: [7_000_000n * 10_000_000n, 700_000n * 10_000_000n], off: false, lie: 0n, coins: ['XLM', 'USDC'] }
  expect(await ask('USDC', 'XLM')).toMatchObject({ name: 'Aquarius USDC/XLM pool', certainty: 'exact', asked: { verdict: 'pass' } })
  expect(await ask('EURC', 'XLM')).toBeUndefined()
})

it('does not believe a "no" for a small amount while a larger one gets home', async () => {
  // Nobody can lose more on one dollar than on the first dollar of a hundred.
  world.books['EURC>USDC'] = n => [[[], n < 50 ? n : n * 1.07]]
  const [one, hundred] = (await look()).seen.laps.filter(l => l.route === 'R03')
  expect(hundred).toMatchObject({ state: 'healthy' })
  expect(one).toMatchObject({ state: 'unknown', reason: 'no_answer', returned: null, stoppedAt: 'Stellar DEX' })
  expect(one!.why).toBe('it would lose 6.55%, but a larger amount gets home, so we cannot tell')
  expect(one!.stops.at(-1)).toMatchObject({ state: 'unsafe_under_policy', lossBps: 655 }) // what we saw is kept
  // The other way round is a real limit.
  world.books['EURC>USDC'] = n => [[[], n < 50 ? n * 1.07 : n]]
  expect((await look()).seen.laps.filter(l => l.route === 'R03').map(l => l.state)).toEqual(['healthy', 'unsafe_under_policy'])
  // A small offer can really be too good.
  world.books['EURC>USDC'] = n => [[[], n < 50 ? n * 1.5 : n * 1.07]]
  expect((await look()).lap('R03')).toMatchObject({ state: 'unsafe_under_policy', reason: 'too_good' })
})

// --- Our own trouble ---

it('switches to a backup when a provider is down, behind, or on the wrong network', async () => {
  const [a, b, c] = watch.rpc.map(u => world.rpc[u]!) as [
    (typeof world.rpc)[string] & {},
    (typeof world.rpc)[string] & {},
    (typeof world.rpc)[string] & {},
  ]
  a.up = false
  b.age = 600
  const { seen } = await look()
  expect(seen.provider).toBe(new URL(watch.rpc[2]!).host)
  expect(seen.skippedProviders).toHaveLength(2)
  expect(seen.laps.every(l => l.state === 'healthy')).toBe(true)
  c.passphrase = 'Test SDF Network ; September 2015'
  const blind = (await look()).seen
  expect(blind).toMatchObject({ provider: null, ledgers: null })
  expect(blind.problems[0]).toContain('different network')
})

it('names every way it could not judge when it sees nothing at all', async () => {
  const seeing = (await look()).seen
  expect(couldTell(seeing)).toBe(true)
  for (const url of watch.rpc) world.rpc[url]!.up = false
  const blind = (await look()).seen
  expect(couldTell(blind)).toBe(false)
  expect(blind.laps.map(l => [l.route, l.name, l.amount])).toEqual(seeing.laps.map(l => [l.route, l.name, l.amount]))
  for (const lap of blind.laps) expect(lap).toMatchObject({ state: 'unknown', reason: 'no_answer', returned: null, stops: [] })
  expect(blind.laps[0]!.why).toBe(blind.problems[0])
})

it('sees that Stellar itself has stopped, and does not take our own blindness for that', async () => {
  const stand = (o: { horizon?: number; ledger?: number } = {}) => {
    world = fresh()
    for (const rpc of Object.values(world.rpc)) rpc!.age = 600
    world.horizon.age = o.horizon ?? 600
    world.rpc[watch.rpc[1]!]!.ledger = o.ledger ?? 1_000
  }
  stand()
  const { seen, lap } = await look()
  expect(seen.stopped).toEqual({ ledger: 1_000, closedAt: '2026-12-23T12:50:00.000Z' })
  expect(lap('R02')).toMatchObject({ state: 'unknown', why: 'Stellar has closed no ledger since 12:50:00 UTC' })
  expect([couldTell(seen), ledgersOf(seen).state]).toEqual([true, 'unavailable'])
  // Horizon still sees new ledgers, or somebody else knows a newer one: then only our providers fell behind.
  for (const o of [{ horizon: 5 }, { ledger: 1_001 }]) {
    stand(o)
    const blind = (await look()).seen
    expect([blind.stopped, couldTell(blind), ledgersOf(blind).state]).toEqual([undefined, false, 'unknown'])
  }
  stand()
  for (const rpc of Object.values(world.rpc)) rpc!.up = false // Horizon alone may only have fallen behind
  expect((await look()).seen.stopped).toBeUndefined()
  world = fresh()
  expect(ledgersOf((await look()).seen).state).toBe('healthy')
})

it('notices when USDC is not worth a dollar any more, also while every trip still gets home', async () => {
  const at = async (cents: bigint) => {
    world = fresh()
    world.reflector.USDC = cents * 10n ** 12n
    world.redstone.USDC = cents * 10n ** 6n
    world.kraken.USDC = null
    world.bitstamp.USDC = null
    const { seen, lap } = await look()
    expect(lap('R04').state).toBe('healthy')
    return pegOf(seen)
  }
  for (const cents of [99n, 100n, 101n]) expect((await at(cents)).state).toBe('healthy')
  expect(await at(90n)).toMatchObject({ state: 'unsafe_under_policy', why: 'one USDC was worth $0.9000' })
  expect((await at(103n)).state).toBe('unsafe_under_policy')
  world.redstone.USDC = 200_000_000n
  expect(pegOf((await look()).seen).state).toBe('unknown') // two sources that disagree are no price
})

it('waits its turn, and tries again when a busy provider turns it away', async () => {
  world.turnAway = 6
  const { seen } = await look()
  expect(seen.laps.every(l => l.state === 'healthy')).toBe(true)
  expect(world.mostAtOnce).toBeLessThanOrEqual(5)
  world.turnAway = 10_000
  const stuck = (await look()).lap('R03')
  expect(stuck).toMatchObject({ state: 'unknown' }) // still our problem, never the market's
})

it('will not add up answers from different moments', async () => {
  world.horizon.ledger = 990
  const { seen } = await look()
  expect(new Set(seen.laps.map(l => l.state))).toEqual(new Set(['stale']))
  expect(seen.laps.every(l => l.returned === null)).toBe(true)
})

it('steadies the public answer', () => {
  expect(confirm([])).toBe('unknown')
  expect(confirm(['healthy', 'degraded', 'healthy'])).toBe('good')
  expect(confirm(['healthy', 'healthy', 'healthy', 'unavailable'])).toBe('good')
  expect(confirm(['healthy', 'healthy', 'healthy', 'unavailable', 'unsafe_under_policy'])).toBe('bad')
  expect(confirm(['unavailable', 'unavailable', 'healthy', 'healthy'])).toBe('bad')
  expect(confirm(['unavailable', 'unknown', 'unavailable'])).toBe('unknown')
  expect(confirm(['healthy', 'healthy', 'healthy', 'unknown', 'stale', 'unknown'])).toBe('unknown')
})

it('reports a stretch of history it can no longer get', async () => {
  const pages: object[] = []
  const net = network()
  net.ask = (async (_url: string, _q: string, params: object) => {
    pages.push(params)
    return { events: [], cursor: `${(BigInt(1_000) << 32n).toString()}-0`, latestLedger: 1_000, oldestLedger: 500 }
  }) as never
  const at = { url: watch.rpc[0]!, ledger: 1_000, ledgerAge: 1, oldest: 500 }
  expect(await follow(net, at, 300)).toMatchObject({ gap: { from: 300, to: 499 }, nextLedger: 1_000 })
  expect(await follow(net, at, 900)).toMatchObject({ gap: null })
  expect(pages).toMatchObject([{ startLedger: 500 }, { startLedger: 895 }])
  await expect(network().provider(NOW + 3_600_000)).rejects.toThrow(NoAnswer)
})

// --- How much can go ---

it('finds the real limits: exact for the pool, sampled for the open market', async () => {
  world.soroswap = 0
  world.dexDepth = 43_210
  const report = await capacity(network(), 'USDC', 'EURC', { amount: 2_500_0000000n }, undefined, NOW)
  expect(report.best).toBe('dex')
  const [dex, pool] = ['dex', 'soroswap'].map(id => report.candidates.find(c => c.id === id))
  expect(dex).toMatchObject({ id: 'dex', certainty: 'sampled', limitedBy: { reason: 'no_depth' } })
  expect(Number(dex!.largestPassing) / 1e7).toBeGreaterThan(43_210 * 0.95)
  expect(Number(dex!.largestPassing) / 1e7).toBeLessThanOrEqual(43_210)
  expect(pool).toMatchObject({ certainty: 'exact', limitedBy: { reason: 'below_floor' }, asked: { verdict: 'fail' } })
  expect(pool!.checks).toHaveLength(3)
  expect(pool!.checks.every(c => c.match)).toBe(true)
  expect(requests.every(r => r.method === 'GET' || r.question !== 'sendTransaction')).toBe(true)
})

it('does not call the pool exact if Soroswap itself gives a different answer', async () => {
  world.soroswap = 0
  world.poolLie = 1n
  const report = await capacity(network(), 'USDC', 'EURC', {}, undefined, NOW)
  expect(report.candidates.find(c => c.id === 'soroswap')!.certainty).toBe('sampled')
  expect(report.problems.join()).toContain('not exact')
})

it('lets a visitor tighten the limit but never loosen it', async () => {
  const limit = async (bps?: number) => (await capacity(network(), 'USDC', 'EURC', {}, bps, NOW)).limits.stopLossBps
  expect([await limit(), await limit(50), await limit(9_000)]).toEqual([300, 50, 300])
  await expect(capacity(network(), 'USDC', 'DOGE', {}, undefined, NOW)).rejects.toThrow('cannot go')
})

it('finds the limit of a round trip', async () => {
  world.dexDepth = 5_000
  const report = await capacity(network(), 'USDC', 'USDC', {}, undefined, NOW)
  expect(report.candidates.map(c => c.id).sort()).toEqual(['R02', 'R03', 'R04', 'R11'])
  expect(report.candidates.find(c => c.id === 'R04')).toMatchObject({ certainty: 'exact', firstFailing: null })
  expect(report.candidates.find(c => c.id === 'R02')!.limitedBy).toMatchObject({ venue: 'Stellar DEX', reason: 'no_depth' })
})

// --- May it go now? ---

const [dex, soroswapPool, aquariusPool] = ['Stellar DEX', 'Soroswap USDC/EURC pool', 'Aquarius USDC/EURC pool']
const may = (amount = 100n, news: Partial<News> = {}, more: { from?: Coin; to?: Coin; maxLossBps?: number } = {}, clock = () => NOW) =>
  maySend(network(), { from: 'USDC', to: 'EURC', amount: amount * 10_000_000n, ...more }, { ...NO_NEWS, ...news }, clock)
const recent = (age = 30, eurc: string | null = '107000000000000'): News['look'] => {
  const price = (usd: string | null) => ({ usd, used: [], rejected: [] })
  return {
    at: new Date(NOW - age * 1_000).toISOString(),
    prices: { USDC: price('100000000000000'), EURC: price(eurc), XLM: price('10000000000000') },
  }
}

it('says go with everything a payment needs, and with the least that keeps the loss inside the limit', async () => {
  const answer = await may()
  expect(answer).toMatchObject({
    answer: 'go',
    question: { from: 'USDC', to: 'EURC', amount: '100.0000000', maxLoss: 0.5 },
    place: aquariusPool,
    contract: watch.contracts.aquariusEurcPool.id,
    arrives: '93.1454361',
    loss: 0.34,
    at: '2026-12-23T13:00:00.000Z',
    validUntil: '2026-12-23T13:01:00.000Z',
    ledger: 1_000,
    smaller: null,
  })
  expect(answer.why).toBe('Aquarius USDC/EURC pool offers 93.14 EURC, 0.34% worse than a fair price, as a quote and not a promise.')
  expect(answer.places.map(p => [p.id, p.answer, p.arrives, p.loss])).toEqual([
    ['aquarius', 'yes', '93.1454361', 0.34],
    ['dex', 'yes', '93.0000000', 0.49],
    ['soroswap', 'yes', '93.0000000', 0.49],
  ])
  // 99.5% of 100 / 1.07, and never rounded down.
  expect(answer.atLeast).toBe('92.9906542')
  expect((await may(100n, {}, { maxLossBps: 40 })).places.map(p => p.answer)).toEqual(['yes', 'no', 'no'])
  expect((await may(100n, {}, { maxLossBps: 9_000 })).question.maxLoss).toBe(3)
  expect(requests.every(r => r.question !== 'sendTransaction')).toBe(true)
})

it('names every coin on the way with its issuer', async () => {
  world.aquarius.off = true
  world.books['USDC>EURC'] = n => [[['XLM', 'EURMTL'], n * 0.934]]
  const { USDC, EURC } = watch.assets
  expect(await may()).toMatchObject({
    answer: 'go',
    place: dex,
    contract: null,
    path: [
      { code: 'USDC', issuer: USDC.issuer },
      { code: 'XLM', issuer: null },
      { code: 'EURMTL', issuer: 'GSOMEONE' },
      { code: 'EURC', issuer: EURC.issuer },
    ],
  })
})

it("takes our watch's prices while they are fresh, and asks for new ones when they are not", async () => {
  const asked = async (look: News['look']) => {
    requests = []
    expect((await may(100n, { look })).answer).toBe('go')
    return requests.length
  }
  expect(await asked(recent())).toBeLessThanOrEqual(9)
  for (const look of [recent(91), recent(-1), recent(30, null)]) expect(await asked(look)).toBeGreaterThan(15)
})

it("works out how much can go with the watch's fresh prices too, and still names their sources", async () => {
  world.priceAge = 2 * 3600
  world.kraken = {}
  world.bitstamp = {}
  const ask = async (known: News['look']) => (await capacity(network(), 'USDC', 'EURC', { amount: 10n ** 9n }, 50, NOW, known)) as any
  expect((await ask(null)).candidates[0]).toMatchObject({ largestPassing: null, certainty: 'incomplete' })
  expect((await ask(recent(91))).candidates[0].largestPassing).toBeNull()
  const known = recent()!
  known.prices.EURC!.used = [{ source: 'Reflector', usd: '107000000000000', at: 5 }]
  const report = await ask(known)
  expect([report.prices, report.candidates.find((c: any) => c.id === 'dex').asked.verdict]).toEqual([known.prices, 'pass'])
})

it('never says go without an agreed price, without sight, or with an answer that came too late', async () => {
  world.priceAge = 2 * 3600
  world.kraken.EURC = null
  const blank = { place: null, contract: null, path: null, arrives: null, atLeast: null, loss: null }
  expect(await may()).toMatchObject({
    ...blank,
    answer: 'cannot tell',
    why: 'We found no agreed price for EURC, so we cannot tell what is fair.',
    places: [{ answer: 'cannot tell' }, { answer: 'cannot tell' }, { answer: 'cannot tell' }],
  })
  world = fresh()
  let calls = 0
  expect(await may(100n, {}, {}, () => (calls++ ? NOW + 60_000 : NOW))).toMatchObject({ ...blank, answer: 'cannot tell' })
  world.rpc[watch.rpc[0]!]!.age = 20
  const behind: typeof fetch = async (url, init) => {
    const answer = await pretend(url, init)
    if (new URL(String(url)).host === 'horizon.stellar.org') answer.headers.set('latest-ledger', '990')
    return answer
  }
  const old = await maySend(new ReadOnlyNetwork(watch, behind, 1), { from: 'USDC', to: 'EURC', amount: 10n ** 9n }, NO_NEWS, () => NOW)
  expect(old).toMatchObject({ ...blank, answer: 'cannot tell', ledger: 990 })
  expect(old.why).toContain('10 ledgers apart')
  for (const url of watch.rpc) world.rpc[url]!.up = false
  expect(await may()).toMatchObject({ ...blank, answer: 'cannot tell', places: [], ledger: null })
})

it('waits while Stellar stands still or USDC is away from its dollar', async () => {
  for (const rpc of Object.values(world.rpc)) rpc!.age = 600
  world.horizon.age = 600
  expect(await may()).toMatchObject({ answer: 'wait', why: 'Stellar itself has closed no ledger since 12:50:00 UTC.' })
  world = fresh()
  const look = recent()!
  look.prices.USDC!.usd = '97000000000000'
  world.dex['USDC>EURC'] = 0.97 / 1.07
  expect(await may(100n, { look })).toMatchObject({
    answer: 'wait',
    why: 'USDC is away from its dollar: one USDC was worth $0.9700.',
    atLeast: null,
  })
  expect(await may(100n, { everywhere: ['USDC is away from one dollar'] })).toMatchObject({
    answer: 'wait',
    why: 'USDC is away from one dollar.',
    place: null,
  })
})

it('never says go to a pool whose code we could not check', async () => {
  const [changed, unseen] = ['its code has changed, and we have not checked the new code', 'we could not check its code']
  const aquarius = (answer: MaySend) => answer.places.find(p => p.id === 'aquarius')
  world.code[watch.contracts.aquariusEurcPool.id] = 'ab'.repeat(32)
  expect(aquarius(await may())).toMatchObject({ answer: 'cannot tell', why: changed })
  world.code[watch.contracts.aquariusEurcPool.id] = 'none'
  expect(aquarius(await may())).toMatchObject({ answer: 'cannot tell', why: unseen })
  world.codeSilent = true
  const answer = await may()
  // Stellar's own exchange runs no contract, so it can still be a yes.
  expect(answer).toMatchObject({ answer: 'go', place: dex, contract: null })
  expect(answer.places.filter(p => p.id !== 'dex').map(p => [p.answer, p.why])).toEqual(Array(2).fill(['cannot tell', unseen]))
  world.dex['USDC>EURC'] = 0.8
  expect(await may()).toMatchObject({ answer: 'cannot tell', place: null, why: expect.stringContaining(unseen) })
  // And the page that says how much can go does not trust it either.
  const size = await capacity(network(), 'USDC', 'EURC', { amount: 10n ** 9n }, undefined, NOW)
  expect(size.candidates.filter(c => c.id !== 'dex').map(c => [c.largestPassing, c.asked?.why])).toEqual(Array(2).fill([null, unseen]))
  expect(size.problems).toEqual([`Soroswap: ${unseen}`, `Aquarius: ${unseen}`])
})

it('stays away from a place with an open problem, and waits when no other is good enough', async () => {
  const trouble = (more: Partial<News['at'][number]> = {}): News['at'][number] => ({
    venue: aquariusPool,
    coins: ['USDC', 'EURC'],
    size: 100_0000000n,
    title: 'It would stop there',
    ...more,
  })
  expect(await may(100n, { at: [trouble()] })).toMatchObject({ answer: 'go', place: expect.not.stringContaining('Aquarius') })
  world.soroswap = 0.8
  world.dex['USDC>EURC'] = 0.8
  expect(await may(100n, { at: [trouble()] })).toMatchObject({
    answer: 'wait',
    why: `Only ${aquariusPool} would do, and our watch has an open problem there: It would stop there.`,
    place: null,
    atLeast: null,
  })
  // It does not say "only" of a place while another one gave no answer.
  world.horizon.up = false
  expect((await may(100n, { at: [trouble()] })).why).toBe(
    `Of the places we could check, which leaves out ${dex}, only ${aquariusPool} would do, and our watch has an open problem there: It would stop there.`,
  )
  world.horizon.up = true
  // It is about this amount when it is about the watched size that covers it. We watch 1 and 100 here.
  expect((await may(50n, { at: [trouble()] })).answer).toBe('wait')
  expect((await may(1n, { at: [trouble()] })).answer).toBe('go')
  expect((await may(500n, { at: [trouble()] })).answer).toBe('wait')
  // Another market at the same place, or another place, is not this one. If we no longer know which, it counts.
  expect((await may(100n, { at: [trouble({ coins: ['XLM', 'USDC'] })] })).answer).toBe('go')
  expect((await may(100n, { at: [trouble({ venue: soroswapPool! })] })).answer).toBe('go')
  expect((await may(100n, { at: [trouble({ coins: null })] })).answer).toBe('wait')
})

it('says that less may fit only when one coin would really go', async () => {
  world.aquarius.held = [900n * 10_000_000n, 841n * 10_000_000n]
  world.soroswap = 0.8
  world.dexDepth = 50
  const answer = await may()
  expect(answer).toMatchObject({ answer: 'wait', place: null, smaller: '/size?on=mainnet&from=USDC&to=EURC&amount=100' })
  expect(answer.why).toBe(
    `No place takes 100 USDC at a loss of 0.5% or less: at ${aquariusPool}, which offers most, it would lose 10.26%. A smaller amount may fit.`,
  )
  // The link asks the same question: every digit, and the payer's own limit.
  const own = await maySend(network(), { from: 'USDC', to: 'EURC', amount: 100_1234567n, maxLossBps: 100 }, NO_NEWS, () => NOW)
  expect(own.smaller).toBe('/size?on=mainnet&from=USDC&to=EURC&amount=100.1234567&maxLoss=1')
  expect(own.why).toMatch(/^No place takes 100.12 USDC at a loss of 1% or less/)
  expect((await may(1_234_567n)).why).toContain('No place takes 1,234,567 USDC')
  const strict = await may(100n, {}, { maxLossBps: 1 })
  expect([strict.answer, strict.smaller]).toEqual(['wait', null])
  expect(strict.why).not.toContain('smaller')
})

it('does not offer a smaller amount when the only place for it has an open problem', async () => {
  world.aquarius.held = [900n * 10_000_000n, 841n * 10_000_000n]
  world.soroswap = 0.8
  world.dex['USDC>EURC'] = 0.8
  const at = (size: bigint) => [{ venue: aquariusPool!, coins: null, size, title: 'It would stop there' }]
  expect((await may(100n, { at: at(100_0000000n) })).smaller).toContain('amount=100') // one coin is not held back by that
  const answer = await may(100n, { at: at(1_0000000n) })
  expect([answer.answer, answer.smaller]).toEqual(['wait', null])
  expect(answer.why).not.toContain('smaller')
  expect((await may(1n, { at: at(1_0000000n) })).answer).toBe('wait') // and so it would have been
})

it('never says go to an offer that is too good to be true, and says that this is why', async () => {
  world.dex['USDC>EURC'] = 0.98
  world.soroswap = 0.8
  world.aquarius.off = true
  const answer = await may()
  expect(answer).toMatchObject({ answer: 'wait', place: null, atLeast: null, smaller: null })
  expect(answer.why).toBe(
    'Stellar DEX offers 4.86% more than is fair, which we would not trust, and no other place takes 100 USDC at a loss of 0.5% or less.',
  )
  world.soroswap = 0.98
  world.aquarius = { ...fresh().aquarius, held: [260_000n * 10_000_000n, 256_000n * 10_000_000n] }
  expect((await may()).why).toMatch(/^(\S+ .*? offers \d\.\d+% more than is fair( and |, which we would not trust\.)){3}$/)
})

it('says "cannot tell" when a place that might have done gave no answer', async () => {
  world.horizon.up = false
  expect((await may()).answer).toBe('go') // another place is good enough
  world.aquarius.off = true
  world.soroswap = 0.8
  const answer = await may()
  expect(answer).toMatchObject({ answer: 'cannot tell', place: null })
  expect(answer.why).toContain(dex)
  await expect(may(100n, {}, { from: 'EURC', to: 'EURC' })).rejects.toThrow('cannot go')
})
