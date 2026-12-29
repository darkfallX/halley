import { fairPrice } from '@orbit/mirror'
import { type Manifest, REASONS_GUARD, guardSaid, tooLate, unlessTooLate, untilInTime } from '@orbit/routes'
import { type Chain, type Question, Refused, address, call, i128, intent, list, symbol, u128, u32, u64 } from '@orbit/stellar'
import { type Keypair, StrKey } from '@stellar/stellar-sdk'
import { AQUARIUS_ROUTER, findAquarius } from './aquarius.ts'
import { AppFault } from './fault.ts'
import type { Journey, Kit } from './journey.ts'
import { type Coin, ONE, USDC, XLM, bestWay, sellExactly, takeDollar, units } from './money.ts'
import { patiently } from './patience.ts'
import { type Step, reasonFor } from './trip.ts'
import { worthOf } from './worth.ts'

/** From github.com/soroswap/core, public/testnet.contracts.json. */
export const SOROSWAP = {
  router: 'CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD',
  factory: 'CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY',
}
export const ROUTES = { out: 'SWAP_OUT', home: 'SWAP_HOME' } as const

type Prices = { out: [bigint, bigint]; home: [bigint, bigint]; sources: string[] }
/** Two real prices from two different companies. Each of our feeds carries one of them. */
export async function realPrices({ real }: Pick<Kit, 'real'>): Promise<Prices> {
  const ask = async () => {
    const look = real.look((await real.provider()).provider)
    const now = Math.floor(Date.now() / 1000)
    const [xlm, usdc] = await Promise.all([fairPrice(look, 'XLM', now), fairPrice(look, 'USDC', now)])
    return { xlm, usdc }
  }
  const { xlm, usdc } = await patiently(ask, { good: p => p.xlm.used.length >= 2 && p.usdc.usd !== null })
  if (!usdc.usd || xlm.used.length < 2) {
    const reasons = (usdc.usd ? xlm : usdc).rejected.map(r => `${r.source}: ${r.why}`)
    throw new Error(`we could not get two real prices that agree (${reasons.join('; ')})`)
  }
  const [one, two] = xlm.used
  const per = (a: bigint, b: bigint) => (a * ONE) / b
  return {
    out: [per(usdc.usd, one!.usd), per(usdc.usd, two!.usd)],
    home: [per(one!.usd, usdc.usd), per(two!.usd, usdc.usd)],
    sources: [one!.source, two!.source],
  }
}

/** R03. The same trade at two places. Our guard decides which of them may have it. */
export const liquidity: Journey = {
  id: 'R03',
  name: 'Choose where to trade',
  apps: ['Soroswap', 'Aquarius', "Stellar's own exchange", 'Our guard'],
  about:
    "The dollar asks for a price at Soroswap, at Aquarius and at Stellar's own exchange. Our guard compares the better pool's offer with real prices, writes its answer on Stellar, and blocks it if it would lose more than 3%.",
  steps: [
    { name: 'dollar', app: "Stellar's own exchange", what: 'Buy exactly one test dollar' },
    { name: 'compare', app: 'Soroswap and Aquarius', what: 'Ask every place for a price, both ways' },
    { name: 'ask-out', app: 'Our guard', what: 'Ask our guard whether the better pool may change the dollar' },
    { name: 'out', app: 'The place that was allowed', what: 'Change the dollar into XLM' },
    { name: 'ask-home', app: 'Our guard', what: 'Ask our guard whether the better pool may change it back' },
    { name: 'home', app: 'The place that was allowed', what: 'Change all the XLM back into dollars' },
  ],
  async run(trip, kit) {
    const { chain, manifest: m } = trip
    if (!m.connected) throw new Error('the Soroswap adapter has not been deployed')
    const { venue } = m.connected
    const { who, atoms: start } = await takeDollar(trip)
    const me = who.publicKey()
    const places = await approved(chain, m)

    await trip.step('compare', async step => {
      const pair = (await chain.read(SOROSWAP.factory, 'get_pair', address(USDC.contract), address(XLM.contract))) as string
      const [[theirs, ours], classic, back, pinned, code, [, home]] = await Promise.all([
        twoPrices(chain, venue, start),
        bestWay(USDC, XLM, { send: start }),
        bestWay(XLM, USDC, { send: 10n * ONE }),
        chain.read(venue, 'pair'),
        chain.code(venue),
        chain.read(...askRouter(XLM, USDC, 10n * ONE)) as Promise<[bigint, bigint]>,
      ])
      await step.see({
        soroswap: `${units(start)} USDC gives ${units(theirs)} XLM, and 10 XLM gives ${units(home)} USDC`,
        stellarExchange: `${units(start)} USDC gives ${classic.way ? units(classic.way.receive) : 'nothing'} XLM, and 10 XLM gives ${back.way ? units(back.way.receive) : 'nothing'} USDC`,
        pool: pair,
        ...(await lookAtAquarius(step, chain, places, start)),
      })
      step.check("our adapter uses the pool Soroswap's own factory names", pair, pinned, 'read')
      step.check('our adapter runs the code we deployed', m.code['soroswap-venue'], code, 'read')
      step.check("our adapter gives the same price as Soroswap's own router", units(theirs), units(ours), 'simulated')
      // A place nobody approved gets nothing, however good its price is.
      const order = await orderFor(chain, m, me, 'out', start, m.pools.A)
      step.check(
        'a place we never approved is refused with code',
        10,
        await reasonFor(() => chain.read(m.guard, 'preview', order)),
        'simulated',
      )
    })

    let atoms = start
    for (const way of ['out', 'home'] as const) {
      const [from, to] = way === 'out' ? [USDC, XLM] : [XLM, USDC]
      const { no, place } = await trip.step(`ask-${way}`, async step => {
        const place = await better(chain, places, from, atoms)
        return { no: await ask(step, chain, m, kit, who, way, atoms, place), place }
      })
      atoms = await trip.step(way, async step => {
        if (!no) return throughGuard(step, chain, m, kit, who, way, atoms, place)
        const { way: classic, raw } = await bestWay(from, to, { send: atoms })
        if (!classic) throw new AppFault(`${no}, and nobody else changes ${from.code} into ${to.code}`)
        await step.see({ chosen: `Stellar's own exchange, because ${no}`, offered: raw })
        return sellExactly(step, who, from, to, atoms, classic, await worthOf(kit, from, to, atoms))
      })
    }
    trip.handOn(atoms)
    trip.limits.push(
      `Test prices are not real prices. This dollar came back as ${units(atoms)}, which says nothing about profit.`,
      'The guard compares with real prices, from two companies, but we run both feeds that carry them. That makes them a test setup, not two independent parties.',
      "Our guard only covers the trade through a pool. On Stellar's own exchange the limit is inside the transaction, and the network enforces it.",
    )
  },
}

const askRouter = (from: Coin, to: Coin, atoms: bigint): Question => [
  SOROSWAP.router,
  'router_get_amounts_out',
  i128(atoms),
  list([address(from.contract), address(to.contract)]),
]
const askVenue = (venue: string, from: Coin, atoms: bigint): Question => [venue, 'quote', address(from.contract), i128(atoms)]
const quote = (chain: Chain, venue: string, from: Coin, atoms: bigint) => chain.read(...askVenue(venue, from, atoms)) as Promise<bigint>

/** The same pool's price, from Soroswap's own router and from our adapter. Others trade there too, so both must be about one moment. */
export async function twoPrices(chain: Chain, venue: string, atoms: bigint): Promise<[theirs: bigint, ours: bigint]> {
  const [router, ours] = await chain.readTogether(askRouter(USDC, XLM, atoms), askVenue(venue, USDC, atoms))
  return [(router as bigint[])[1]!, ours as bigint]
}

type Place = { name: 'Soroswap' | 'Aquarius'; venue: string; pool?: string }
/** The pools that our own rules allow on Stellar right now. The guard would turn any other one down. */
async function approved(chain: Chain, m: Manifest): Promise<Place[]> {
  const soroswap: Place = { name: 'Soroswap', venue: m.connected!.venue }
  const [aquarius, ...rules] = await Promise.all([
    findAquarius(chain),
    ...Object.values(ROUTES).map(
      r => chain.read(m.policy, 'active_policy', symbol(r)) as Promise<[number, { venues: { address: string }[] }]>,
    ),
  ])
  if (!aquarius || !rules.every(([, rule]) => rule.venues.some(v => v.address === aquarius.contract))) return [soroswap]
  return [soroswap, { name: 'Aquarius', venue: aquarius.contract, pool: aquarius.pool }]
}

/** The pool that pays the most for these coins. One that does not answer is left out, as long as another does. */
async function better(chain: Chain, places: Place[], from: Coin, atoms: bigint): Promise<Place> {
  const offers = await Promise.allSettled(places.map(p => quote(chain, p.venue, from, atoms)))
  let [best, most] = [places[0]!, -1n]
  offers.forEach((o, i) => {
    if (o.status === 'fulfilled' && o.value > most) [best, most] = [places[i]!, o.value]
  })
  return best
}

async function lookAtAquarius(step: Step, chain: Chain, places: Place[], atoms: bigint) {
  const place = places.find(p => p.name === 'Aquarius')
  if (!place?.pool) return {}
  const pair = [USDC, XLM].map(c => c.contract)
  const [pools, tokens] = await Promise.all([
    chain.read(AQUARIUS_ROUTER, 'get_pools', list(pair.sort(byContract).map(address))) as Promise<Record<string, string>>,
    chain.read(place.pool, 'get_tokens') as Promise<string[]>,
  ])
  const [from, to] = [tokens.indexOf(USDC.contract), tokens.indexOf(XLM.contract)]
  const [theirs, ours] = (await chain.readTogether(
    [place.pool, 'estimate_swap', u32(from), u32(to), u128(atoms)],
    askVenue(place.venue, USDC, atoms),
  )) as [bigint, bigint]
  step.check("our other adapter uses a pool that Aquarius's own router lists", true, Object.values(pools).includes(place.pool), 'read')
  step.check('our other adapter gives the same price as that pool', units(theirs), units(ours), 'simulated')
  return { aquarius: `${units(atoms)} USDC gives ${units(ours)} XLM` }
}
/** The order that contracts sort addresses in. */
const byContract = (a: string, b: string) => Buffer.compare(StrKey.decodeContract(a), StrKey.decodeContract(b))

export async function orderFor(chain: Chain, m: Manifest, owner: string, way: 'out' | 'home', atoms: bigint, venue = m.connected!.venue) {
  const [from, to] = way === 'out' ? [USDC, XLM] : [XLM, USDC]
  const [nonce, ledger, policy] = await Promise.all([
    chain.read(m.guard, 'next_nonce', address(owner)) as Promise<bigint>,
    chain.ledger(),
    chain.read(m.policy, 'active_policy', symbol(ROUTES[way])) as Promise<[number, unknown]>,
  ])
  return intent({
    owner,
    recipient: owner,
    route: ROUTES[way],
    revision: policy[0],
    venue,
    token_in: from.contract,
    token_out: to.contract,
    amount_in: atoms,
    min_out: 0n,
    nonce,
    expires_ledger: ledger + 20,
  })
}

/** Puts today's real prices on our two test feeds. They go stale after a minute, on purpose. */
async function setPrices(chain: Chain, m: Manifest, kit: Kit, way: 'out' | 'home') {
  const prices = await realPrices(kit)
  const sent = await Promise.all(
    m.connected!.feeds[way].map((feed, i) => chain.send(kit.feeders[i]!, call(feed, 'set', i128(prices[way][i]!), u64(0n)))),
  )
  const [from, to] = way === 'out' ? ['USDC', 'XLM'] : ['XLM', 'USDC']
  return Object.fromEntries(
    prices.sources.map((s, i) => [`price from ${s}`, `1 ${from} is ${units(prices[way][i]!)} ${to} (${sent[i]!.hash})`]),
  )
}

/** Null when our guard allows it. Otherwise why not, in words. */
async function ask(
  step: Step,
  chain: Chain,
  m: Manifest,
  kit: Kit,
  who: Keypair,
  way: 'out' | 'home',
  atoms: bigint,
  { name, venue }: Place,
) {
  const [from, to] = way === 'out' ? [USDC, XLM] : [XLM, USDC]
  const me = who.publicKey()
  const offer = await quote(chain, venue, from, atoms)
  const order = await untilInTime(m.guard, async () => {
    await step.see({
      ...(await setPrices(chain, m, kit, way)),
      offered: `${name}: ${units(offer)} ${to.code} for ${units(atoms)} ${from.code}`,
    })
    const order = await orderFor(chain, m, me, way, atoms, venue)
    await unlessTooLate(m.guard, chain.read(m.guard, 'preview', order))
    return order
  })
  const { value, changed } = await step.send({
    from: who,
    call: call(m.guard, 'check_and_record', order),
    watch: [
      [me, USDC],
      [me, XLM],
    ],
    protectedBy: 'Our guard. Its answer is written on Stellar',
  })
  const [answer, code = 0] = value as [string, number?]
  const late = tooLate(code)
  const why = late ?? REASONS_GUARD[code] ?? 'unknown'
  step.note({ guardSays: answer === 'Accepted' ? 'yes' : `no, code ${code}: ${why}` })
  step.check('only asking moved no coins', '0,0', changed.join(), 'settled')
  return answer === 'Accepted' ? null : `our guard ${late ? 'could not judge' : 'refused'} ${name}: ${why}`
}

/** Our guard's "no", in words. When it came too late it is about us, so it is no longer a refusal. */
export async function guarded<T>(guard: string, work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    const said = guardSaid(error, guard)
    if (!said) throw error
    throw said.tooLate ? new Error(said.why) : new Refused(`our guard stopped the trade: ${said.why}`, (error as Refused).code, guard)
  })
}

async function throughGuard(
  step: Step,
  chain: Chain,
  m: Manifest,
  kit: Kit,
  who: Keypair,
  way: 'out' | 'home',
  atoms: bigint,
  { name, venue }: Place,
): Promise<bigint> {
  const [from, to] = way === 'out' ? [USDC, XLM] : [XLM, USDC]
  const me = who.publicKey()
  const allowed = untilInTime(m.guard, async () => {
    await step.see({ chosen: `${name}, because our guard allowed it`, ...(await setPrices(chain, m, kit, way)) })
    const order = await orderFor(chain, m, me, way, atoms, venue)
    const checks = (await chain.read(m.guard, 'preview', order)) as { floor_out: bigint; reference_out: bigint }
    return { order, ...checks }
  })
  const { order, floor_out, reference_out } = await guarded(m.guard, allowed)
  step.note({ fair: `${units(reference_out)} ${to.code}`, atLeast: `${units(floor_out)} ${to.code}` })
  const trade = step.send({
    from: who,
    call: call(m.guard, 'execute_exact_in', order),
    watch: [
      [me, from],
      [me, to],
    ],
    protectedBy: 'Our guard. It measures what arrives, and undoes everything if that is too little',
  })
  const { value, changed } = await guarded(m.guard, trade)
  const receipt = value as { debit: bigint; credit: bigint }
  step.check(`${from.code} sent`, units(atoms), units(-changed[0]!), 'settled')
  step.check(`${to.code} received is what the guard's receipt says`, units(receipt.credit), units(changed[1]!), 'settled')
  step.check('at least the smallest amount arrived', true, changed[1]! >= floor_out, 'settled')
  return changed[1]!
}
