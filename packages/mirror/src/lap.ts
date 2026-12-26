import { Address, xdr } from '@stellar/stellar-sdk'
import { formatUnits, mulDivFloor, parseUnits } from '@orbit/domain'
import { type Candidate, type Judge, NoAnswer, SaidNo, type StopPlan } from '@orbit/market'
import type { Look } from './network.ts'
import type { FairPrice } from './prices.ts'
import type { Coin } from './watch.ts'

export type Prices = Record<Coin, FairPrice>
const address = (a: string) => new Address(a).toScVal()
export const i128 = (n: bigint) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: n >> 64n, lo: n & ((1n << 64n) - 1n) }))

const u32 = (n: number) => xdr.ScVal.scvU32(n)
const u128 = (n: bigint) => xdr.ScVal.scvU128(new xdr.Uint128Parts({ hi: n >> 64n, lo: n & ((1n << 64n) - 1n) }))

export const SOROSWAP = 'Soroswap USDC/EURC pool'
export const soroswapPath = (look: Look, from: Coin, to: Coin) =>
  xdr.ScVal.scvVec([from, to].map(c => address(look.network.watch.assets[c].contract)))

/** Asks Soroswap itself. */
export const soroswap = (look: Look, from: Coin, to: Coin): StopPlan => {
  const router = look.network.watch.contracts.soroswapRouter.id
  const path = soroswapPath(look, from, to)
  return {
    venue: SOROSWAP,
    from,
    to,
    basis: 'quoted',
    async quote(amount) {
      await look.trust('soroswapRouter', 'soroswapPool')
      const amounts = (await look.read(router, 'router_get_amounts_out', i128(amount), path)) as bigint[]
      if (amounts.length !== 2 || amounts[0] !== amount) throw new NoAnswer('the quote was for something else')
      return { received: amounts[1]!, via: [] }
    },
    async need(wanted) {
      await look.trust('soroswapRouter', 'soroswapPool')
      const amounts = (await look.read(router, 'router_get_amounts_in', i128(wanted), path)) as bigint[]
      if (amounts.length !== 2 || amounts[1] !== wanted) throw new NoAnswer('the quote was for something else')
      return amounts[0]!
    },
  }
}

/** The pool we watch for each coin against USDC. Between EURC and XLM, Aquarius has no pool worth asking. */
const AQUARIUS = { EURC: 'aquariusEurcPool', XLM: 'aquariusXlmPool' } as const
export const aquariusPool = (from: Coin, to: Coin) => {
  const other = from === 'USDC' ? to : to === 'USDC' ? from : null
  return !other || other === 'USDC' ? null : { name: AQUARIUS[other], venue: `Aquarius USDC/${other} pool` }
}
/** Which of the pool's two coins goes in. A quote is given even while trading is switched off, so the switch is read too. */
export async function aquariusSides(look: Look, from: Coin, to: Coin): Promise<[into: 0 | 1, out: 0 | 1]> {
  const { name } = aquariusPool(from, to)!
  await look.trust(name)
  const { contracts, assets } = look.network.watch
  const [coins, off] = (await Promise.all(['get_tokens', 'get_is_killed_swap'].map(m => look.read(contracts[name].id, m)))) as [
    string[],
    boolean,
  ]
  const into = coins.indexOf(assets[from].contract)
  if (into < 0 || coins[1 - into] !== assets[to].contract) throw new NoAnswer('the pool holds other coins')
  if (off) throw new SaidNo('trading in this pool is switched off', 'frozen')
  return into ? [1, 0] : [0, 1]
}

/** Asks the pool itself. */
export const aquarius = (look: Look, from: Coin, to: Coin): StopPlan => {
  const { name, venue } = aquariusPool(from, to)!
  const ask = async (method: string, amount: bigint) =>
    (await look.read(
      look.network.watch.contracts[name].id,
      method,
      ...(await aquariusSides(look, from, to)).map(u32),
      u128(amount),
    )) as bigint
  return {
    venue,
    from,
    to,
    basis: 'quoted',
    quote: async amount => ({ received: await ask('estimate_swap', amount), via: [] }),
    need: wanted => ask('estimate_swap_strict_receive', wanted),
  }
}

type PathRecord = { source_amount: string; destination_amount: string; path: { asset_code?: string; asset_issuer?: string }[] } & Partial<
  Record<`${'source' | 'destination'}_asset_${'code' | 'issuer'}`, string>
>
const nameOf = (code: string, issuer: string | null) => (issuer ? `${code}:${issuer}` : 'XLM')

/** With `direct`, only a trade straight from one coin to the other counts, even if a detour pays more. */
export const stellarDex = (look: Look, from: Coin, to: Coin, direct = false): StopPlan => {
  const { horizon, assets } = look.network.watch
  const [source, target] = [assets[from].issuer, assets[to].issuer]
  const list = (code: Coin, issuer: string | null) => (issuer ? `${code}:${issuer}` : 'native')
  const exact = (side: 'source' | 'destination', code: Coin, issuer: string | null): Record<string, string> =>
    issuer
      ? { [`${side}_asset_type`]: 'credit_alphanum4', [`${side}_asset_code`]: code, [`${side}_asset_issuer`]: issuer }
      : { [`${side}_asset_type`]: 'native' }

  async function paths(kind: 'strict-send' | 'strict-receive', amount: bigint, query: Record<string, string>) {
    const { json } = await look.get(`${horizon}/paths/${kind}?${new URLSearchParams(query)}`)
    const records = (json as { _embedded?: { records?: PathRecord[] } })._embedded?.records
    if (!records) throw new NoAnswer('Horizon sent no list of paths')
    const is = (r: PathRecord, side: 'source' | 'destination', code: Coin, issuer: string | null) =>
      r[`${side}_asset_code`] === (issuer ? code : undefined) && r[`${side}_asset_issuer`] === (issuer ?? undefined)
    return records.map(r => {
      const coins = [nameOf(from, source), ...r.path.map(p => nameOf(p.asset_code ?? 'XLM', p.asset_issuer ?? null)), nameOf(to, target)]
      const [sent, received] = [parseUnits(r.source_amount, 7), parseUnits(r.destination_amount, 7)]
      if (!is(r, 'source', from, source) || !is(r, 'destination', to, target) || (kind === 'strict-send' ? sent : received) !== amount)
        throw new NoAnswer('Horizon answered about something else')
      const path = [
        { code: from, issuer: source },
        ...r.path.map(p => ({ code: p.asset_code ?? 'XLM', issuer: p.asset_issuer ?? null })),
        { code: to, issuer: target },
      ]
      const markets = coins.slice(1).map((c, i) => `${coins[i]} > ${c}`)
      return { sent, received, via: r.path.map(p => p.asset_code ?? 'XLM'), path, markets }
    })
  }
  return {
    venue: 'Stellar DEX',
    from,
    to,
    basis: 'quoted',
    async quote(amount, used) {
      const offers = async (sent: bigint) =>
        (
          await paths('strict-send', sent, {
            ...exact('source', from, source),
            source_amount: formatUnits(sent, 7),
            destination_assets: list(to, target),
          })
        )
          .filter(o => !direct || !o.via.length)
          .sort((a, b) => (a.received > b.received ? -1 : 1))
      const all = await offers(amount)
      const top = all[0]
      if (!top) throw new SaidNo('nobody is offering this trade', 'no_depth')
      // Coming back the other way is fine: it meets different orders, and in a pool the first trade moved the price our way.
      let best = all.find(o => !o.markets.some(m => used.has(m)))
      if (!best || top.received > best.received) {
        // The same trade again meets only what the first one left: what twice the amount brings, less what the first half brings.
        const twice = (await offers(amount * 2n)).find(o => o.markets.join() === top.markets.join())
        const second = twice ? twice.received - top.received : 0n
        if (second > (best?.received ?? 0n)) best = { ...top, received: second }
      }
      if (!best) throw new NoAnswer('every way repeats a trade this lap already made, and nobody quotes a second one')
      best.markets.forEach(m => used.add(m))
      return { received: best.received, via: best.via, path: best.path }
    },
    async need(wanted) {
      const all = await paths('strict-receive', wanted, {
        source_assets: list(from, source),
        ...exact('destination', to, target),
        destination_amount: formatUnits(wanted, 7),
      })
      const best = all.sort((a, b) => (a.sent < b.sent ? -1 : 1))[0]
      if (!best) throw new SaidNo('nobody is offering that much', 'no_depth')
      return best.sent
    },
  }
}

type Place = { id: string; plan: StopPlan; contract: string | null; code: string[] }
/** Every place we ask about one trade. `contract` is what a payment would call there, and `code` whose code it rests on. */
export const placesFor = (look: Look, from: Coin, to: Coin): Place[] => {
  const { contracts } = look.network.watch
  const pool = aquariusPool(from, to)
  return [
    { id: 'dex', plan: stellarDex(look, from, to), contract: null, code: [] },
    ...(from !== 'XLM' && to !== 'XLM'
      ? [
          {
            id: 'soroswap',
            plan: soroswap(look, from, to),
            contract: contracts.soroswapRouter.id,
            code: ['soroswapRouter', 'soroswapPool'],
          },
        ]
      : []),
    ...(pool ? [{ id: 'aquarius', plan: aquarius(look, from, to), contract: contracts[pool.name].id, code: [pool.name] }] : []),
  ]
}

const RATE = 10n ** 12n
/** Lends the coins and takes them straight back. Works out both from the pool's own numbers and rounding. */
export const blend = (look: Look, coin: Coin): StopPlan => ({
  venue: 'Blend',
  from: coin,
  to: coin,
  basis: 'calculated',
  async quote(amount) {
    await look.trust('blendPool')
    const { assets, contracts } = look.network.watch
    const [pool, token] = [contracts.blendPool.id, assets[coin].contract]
    const [config, reserve, cash] = (await Promise.all([
      look.read(pool, 'get_config'),
      look.read(pool, 'get_reserve', address(token)),
      look.read(token, 'balance', address(pool)),
    ])) as [{ status: number }, { config: { enabled: boolean; supply_cap: bigint }; data: { b_rate: bigint; b_supply: bigint } }, bigint]
    // From Blend's own source: above 3 deposits are off, and above 1 borrowing is off.
    if (config.status > 3 || !reserve.config.enabled) throw new SaidNo('the pool is frozen and takes no deposits', 'frozen')
    const { b_rate, b_supply } = reserve.data
    if (mulDivFloor(b_supply, b_rate, RATE) + amount > reserve.config.supply_cap)
      throw new SaidNo("the deposit would go over the pool's limit", 'too_large')
    if (cash < amount) throw new SaidNo('the pool has too little cash to be sure of paying this back', 'no_depth')
    return {
      received: mulDivFloor(mulDivFloor(amount, RATE, b_rate), b_rate, RATE),
      via: [],
      ...(config.status > 1 ? { warning: 'borrowing is switched off, but deposits and withdrawals work' } : {}),
    }
  },
})

/** Round trips that start and end in USDC. */
export const LAPS: { id: string; name: string; oneFormula: boolean; stops: (look: Look) => StopPlan[] }[] = [
  {
    id: 'R02',
    name: 'Three currencies on the Stellar DEX',
    oneFormula: false,
    stops: l => [stellarDex(l, 'USDC', 'EURC'), stellarDex(l, 'EURC', 'XLM'), stellarDex(l, 'XLM', 'USDC')],
  },
  {
    id: 'R03',
    name: 'Out through a Soroswap pool, home on the Stellar DEX',
    oneFormula: false,
    stops: l => [soroswap(l, 'USDC', 'EURC'), stellarDex(l, 'EURC', 'USDC')],
  },
  { id: 'R04', name: 'Into Blend and back', oneFormula: true, stops: l => [blend(l, 'USDC')] },
  {
    id: 'R11',
    name: 'Out through an Aquarius pool, home on the Stellar DEX',
    oneFormula: false,
    stops: l => [aquarius(l, 'USDC', 'EURC'), stellarDex(l, 'EURC', 'USDC')],
  },
]
/** Round trips that fit in one payment. Each stop is a single trade, because the payment must name its whole path. */
export const ONE_PAYMENT_LAPS: typeof LAPS = [
  {
    id: 'C01',
    name: 'Out into XLM and home',
    oneFormula: false,
    stops: l => [stellarDex(l, 'USDC', 'XLM', true), stellarDex(l, 'XLM', 'USDC', true)],
  },
  {
    id: 'C02',
    name: 'Out through euros and XLM, and home',
    oneFormula: false,
    stops: l => [stellarDex(l, 'USDC', 'EURC', true), stellarDex(l, 'EURC', 'XLM', true), stellarDex(l, 'XLM', 'USDC', true)],
  },
]
export const lapCandidates = (look: Look, laps = LAPS): Candidate[] =>
  laps.map(l => ({ id: l.id, name: l.name, oneFormula: l.oneFormula, stops: l.stops(look) }))

export function judge(prices: Prices, limits: { stopLossBps: number; lapLossBps: number }): Judge {
  const fair = (from: string, to: string, amount: bigint) => {
    const [a, b] = [prices[from as Coin].usd, prices[to as Coin].usd]
    return a === null || b === null ? null : mulDivFloor(amount, a, b)
  }
  return { fair, stopLossBps: limits.stopLossBps, tripLossBps: limits.lapLossBps }
}
