import { readFile, readdir } from 'node:fs/promises'
import { Keypair, TransactionBuilder, nativeToScVal, scValToNative, xdr, Address } from '@stellar/stellar-sdk'
import { beforeEach, expect, it } from 'vitest'
import { NoAnswer, ReadOnlyNetwork, agree, confirm, follow, observe, shortfall, type Reading, type Watch } from '../src/index.ts'

const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
const NOW = Date.UTC(2026, 11, 23, 13)
const now = NOW / 1000
const E14 = 10n ** 14n

/** A small pretend network. Each test changes only what it is about. */
let world: ReturnType<typeof fresh>
let requests: { url: string; method: string; question?: string }[]
const fresh = () => ({
  ledger: 1_000,
  rpc: Object.fromEntries(watch.rpc.map(u => [u, { up: true, age: 5, passphrase: watch.passphrase }])),
  horizon: { up: true, ledger: 1_000 },
  reflector: { USDC: E14, EURC: (E14 * 107n) / 100n, XLM: E14 / 10n } as Record<string, bigint>,
  redstone: { USDC: 100_000_000n, EURC: 107_000_000n, XLM: 10_000_000n } as Record<string, bigint>,
  priceAge: 60,
  kraken: { USDC: ['1.0000', '1.0000'], EURC: ['1.0700', '1.0700'], XLM: ['0.1', '0.1'] } as Record<string, [string, string] | null>,
  bitstamp: { USDC: '1.00', XLM: '0.10' } as Record<string, string | null>,
  /** What one coin fetches on the Stellar DEX, by direction. */
  dex: { 'USDC>EURC': 0.93, 'EURC>XLM': 10.7, 'XLM>USDC': 0.1, 'EURC>USDC': 1.07 } as Record<string, number>,
  dexPath: {} as Record<string, string[]>,
  soroswap: 0.93,
  blend: { status: 1, cash: 10n ** 15n },
  code: {} as Record<string, string>,
})
const coinOf = (contract: string) => Object.entries(watch.assets).find(([, a]) => a.contract === contract)![0]

const pretend: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const body = init?.body ? JSON.parse(String(init.body)) : null
  requests.push({ url: url.href, method: init?.method ?? 'GET', question: body?.method })
  expect(init?.redirect).toBe('error')
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { date: new Date(NOW).toUTCString() } })
  const rpc = world.rpc[url.href.replace(/\/$/, '')]
  if (rpc) {
    if (!rpc.up) throw new Error('connection refused')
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
  if (url.host === 'api.exchange.coinbase.com') return reply({}, 503)
  if (!world.horizon.up) return reply({}, 503)
  if (url.pathname === '/') return reply({ network_passphrase: watch.passphrase, history_latest_ledger: world.horizon.ledger })
  if (url.pathname.startsWith('/accounts/')) return reply({ flags: { auth_required: false, auth_revocable: true, auth_immutable: false, auth_clawback_enabled: false } })
  const [from, to] = [url.searchParams.get('source_asset_code') ?? 'XLM', url.searchParams.get('destination_assets')!.split(':')[0]!.replace('native', 'XLM')]
  const rate = world.dex[`${from}>${to}`]
  const out = to === 'XLM' ? {} : { destination_asset_code: to, destination_asset_issuer: watch.assets[to as 'USDC'].issuer }
  const path = (world.dexPath[`${from}>${to}`] ?? []).map(c => ({ asset_code: c, asset_issuer: watch.assets[c as 'USDC'].issuer }))
  return reply({ _embedded: { records: rate ? [{ destination_amount: (Number(url.searchParams.get('source_amount')) * rate).toFixed(7), path, ...out }] : [] } })
}

async function answer(question: string, params: any, rpc: { age: number; passphrase: string }) {
  if (question === 'getNetwork') return { passphrase: rpc.passphrase }
  if (question === 'getHealth') return { latestLedger: world.ledger, oldestLedger: 100, latestLedgerCloseTime: String(now - rpc.age) }
  if (question === 'getLedgerEntries') {
    return { entries: params.keys.map((key: string) => {
      const contract = Address.fromScAddress((xdr.LedgerKey.fromXDR(key, 'base64') as any).contractData.contract).toString()
      const known = Object.values(watch.contracts).find(c => c.id === contract)!
      const executable = xdr.ContractExecutable.fromXDR('00000000' + (world.code[contract] ?? known.code), 'hex')
      const val = xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null }))
      const data = new xdr.ContractDataEntry({ ext: xdr.ExtensionPoint.fromXDR('00000000', 'hex'), contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent, val } as any)
      return { key, xdr: xdr.LedgerEntryData.contractData(data).toXDR('base64') }
    }) }
  }
  const tx = TransactionBuilder.fromXDR(params.transaction, watch.passphrase) as any
  expect(tx.signatures).toHaveLength(0)
  const invoke = tx.operations[0].func.invokeContract
  const [contract, method] = [Address.fromScAddress(invoke.contractAddress).toString(), String(invoke.functionName)]
  const args = invoke.args.map(scValToNative)
  const stamp = BigInt(now - world.priceAge)
  const value = (() => {
    if (contract === watch.contracts.reflector.id) return { price: world.reflector[args[0][1]], timestamp: stamp }
    if (contract === watch.contracts.redstone.id) return { price: world.redstone[coinOf(args[0][1])], timestamp: stamp }
    if (method === 'router_get_amounts_out') return [args[0], BigInt(Math.floor(Number(args[0]) * world.soroswap))]
    if (method === 'get_config') return { status: world.blend.status }
    if (method === 'get_reserve') return { config: { enabled: true, supply_cap: 10n ** 16n }, data: { b_rate: 1_163_397_152_398n, b_supply: 10n ** 13n } }
    if (method === 'balance') return world.blend.cash
    return null
  })()
  if (value === null) return { latestLedger: world.ledger, error: 'HostError: Error(Contract, #1)' }
  return { latestLedger: world.ledger, results: [{ xdr: native(value).toXDR('base64') }] }
}
/** Amounts are i128 on Stellar, and everything else keeps its obvious type. */
function native(v: any): xdr.ScVal {
  if (Array.isArray(v)) return xdr.ScVal.scvVec(v.map(native))
  if (typeof v === 'bigint') return nativeToScVal(v, { type: 'i128' })
  if (typeof v === 'number') return xdr.ScVal.scvU32(v)
  if (typeof v === 'object') return xdr.ScVal.scvMap(Object.keys(v).sort().map(k => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: native(v[k]) })))
  return nativeToScVal(v)
}

beforeEach(() => {
  world = fresh()
  requests = []
})
const network = () => new ReadOnlyNetwork({ ...watch, amounts: ['1', '100'] }, pretend)
const look = async () => {
  const seen = await observe(network(), undefined, NOW)
  return { seen, lap: (route: string) => seen.laps.find(l => l.route === route)! }
}

it('sees a healthy network, and shows which sources it used', async () => {
  const { seen } = await look()
  expect(seen.problems).toEqual([])
  expect(seen.laps.map(l => l.state)).toEqual(Array(6).fill('healthy'))
  expect(seen.prices.EURC!.used.map(u => u.source).sort()).toEqual(['Kraken', 'RedStone', 'Reflector'])
  expect(seen.prices.EURC!.rejected.map(r => r.source)).toEqual(['Chainlink'])
  expect(seen.changedCode).toEqual([])
  expect(seen.issuers).toEqual({ USDC: { mustApproveHolders: false, canFreeze: true, canTakeBack: false }, EURC: { mustApproveHolders: false, canFreeze: true, canTakeBack: false } })
  expect(seen.inputs.length).toBeGreaterThan(20)
})

// --- It cannot send ---

it('asks only read-only questions, with nothing signed', async () => {
  await observe(network(), undefined, NOW)
  await follow(network(), { url: watch.rpc[0]!, ledger: 1_000, ledgerAge: 1, oldest: 100 }, 990).catch(() => {})
  for (const r of requests) {
    if (r.method === 'POST') expect(['getHealth', 'getNetwork', 'getLedgerEntries', 'simulateTransaction', 'getEvents']).toContain(r.question)
    else expect(r.method).toBe('GET')
  }
})

it('refuses to send even a perfectly good signed transaction', async () => {
  const net = network()
  for (const question of ['sendTransaction', 'SENDTRANSACTION', 'constructor', '__proto__']) await expect(net.ask(watch.rpc[0]!, question as never, { transaction: 'AAAA' })).rejects.toThrow('not a read-only question')
  await expect(net.ask('https://evil.example', 'getHealth')).rejects.toThrow('not an approved provider')
  for (const url of ['https://evil.example/', 'http://horizon.stellar.org/', 'https://horizon.stellar.org.evil.example/', 'https://friendbot.stellar.org/']) expect(() => net.get(url)).toThrow('not an approved source')
  expect(requests).toEqual([])
})

it('has no way to sign: the package never loads keys, wallets or the sending code', async () => {
  const files = await readdir('packages/mirror/src')
  const text = (await Promise.all(files.map(f => readFile(`packages/mirror/src/${f}`, 'utf8')))).join('\n')
  expect([...new Set([...text.matchAll(/from '([^.'][^']*)'/g)].map(m => m[1]))].sort()).toEqual(['@orbit/domain', '@orbit/sdk', '@stellar/stellar-sdk'])
  const used = [...text.matchAll(/import (?:type )?\{([^}]*)\} from '@stellar\/stellar-sdk'/g)].flatMap(m => m[1]!.split(',').map(s => s.trim()))
  expect([...new Set(used)].sort()).toEqual(['Account', 'Address', 'Contract', 'StrKey', 'TransactionBuilder', 'scValToNative', 'xdr'])
  expect(text).not.toMatch(/\.sign\(|import\(|require\(/)
  const { dependencies } = JSON.parse(await readFile('packages/mirror/package.json', 'utf8'))
  expect(Object.keys(dependencies).sort()).toEqual(['@orbit/domain', '@orbit/sdk', '@stellar/stellar-sdk'])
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
  expect(lap('R03')).toMatchObject({ state: 'unknown', returned: null, why: 'no agreed price for EURC' })
  expect(lap('R03').stops[0]!.fault).toBe('prices')
  expect(lap('R04').state).toBe('healthy') // the same coin back needs no price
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

it('may come back through a market, but never repeats a trade in the same direction', async () => {
  world.dexPath['EURC>XLM'] = ['USDC'] // EURC > USDC > XLM: the way back
  expect((await look()).lap('R02').state).toBe('healthy')
  world.dexPath['XLM>USDC'] = ['USDC', 'EURC'] // XLM > USDC > EURC > USDC repeats USDC > EURC
  expect((await look()).lap('R02')).toMatchObject({ state: 'unavailable', why: 'every path repeats a trade this lap already made' })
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
})

// --- Our own trouble ---

it('switches to a backup when a provider is down, behind, or on the wrong network', async () => {
  const [a, b, c] = watch.rpc.map(u => world.rpc[u]!) as [typeof world.rpc[string] & {}, typeof world.rpc[string] & {}, typeof world.rpc[string] & {}]
  a.up = false
  b.age = 600
  const { seen } = await look()
  expect(seen.provider).toBe(new URL(watch.rpc[2]!).host)
  expect(seen.skippedProviders).toHaveLength(2)
  expect(seen.laps.every(l => l.state === 'healthy')).toBe(true)
  c.passphrase = 'Test SDF Network ; September 2015'
  const blind = (await look()).seen
  expect(blind).toMatchObject({ provider: null, laps: [], ledgers: null })
  expect(blind.problems[0]).toContain('different network')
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

it('rounds a loss against us', () => {
  expect(shortfall(10_000n, 9_999n)).toBe(1)
  expect(shortfall(1_000_000n, 999_999n)).toBe(1)
  expect(shortfall(1_000_000n, 1_000_001n) + 0).toBe(0)
  expect(shortfall(10_000n, 0n)).toBe(10_000)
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
