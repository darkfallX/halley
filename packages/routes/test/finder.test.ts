import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { type Chain, NoAnswer, Refused, type Trip } from '@orbit/stellar'
import { type Fault, type Scene, whatBroke } from '../src/finder.ts'

const UNIT = 10_000_000n
const NOW = Date.UTC(2026, 11, 26)
const DAY = 86_400
const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n))
const [guard, policy, poolA, poolC, price1, price2, usd, eur] = [1, 2, 3, 4, 5, 6, 7, 8].map(contract) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
]
const owner = Keypair.random().publicKey()
const [dollar, euro] = [
  { name: 'dollar', id: usd },
  { name: 'euro', id: eur },
]
const [A, C] = [
  { name: 'Pool A', id: poolA },
  { name: 'Pool C', id: poolC },
]
const PRICES = [
  { name: 'Price 1', id: price1 },
  { name: 'Price 2', id: price2 },
]
const shared = { guard, policy, route: 'OUT', owner, amount: UNIT, pools: [A, C], prices: PRICES }
const out: Scene = { ...shared, pool: A, pays: dollar, gets: euro }
const home: Scene = { ...shared, pool: C, pays: euro, gets: dollar }

/** A healthy route. Each case changes only what somebody did to it. */
const healthy = () => ({
  holds: { [poolA]: [100_000n * UNIT, 100_000n * UNIT], [poolC]: [100_000n * UNIT, 100_000n * UNIT] } as Record<string, [bigint, bigint]>,
  price: { [price1]: UNIT, [price2]: UNIT } as Record<string, bigint>,
  age: { [price1]: 60, [price2]: 60 } as Record<string, number>,
  frozen: [] as string[],
})
type World = ReturnType<typeof healthy>

/** A network where everything can be read, as on Stellar. It writes down what it was asked. */
function network(world: World) {
  const asked: string[] = []
  const answer = (id: string, method: string, who?: unknown) => {
    asked.push(method)
    if (method === 'latest') return { price: world.price[id]!, timestamp: BigInt(NOW / 1_000 - world.age[id]!) }
    if (method === 'active_policy') return [1, { max_feed_age_secs: BigInt(DAY) }]
    if (method === 'reserves') return world.holds[id]!
    if (method === 'authorized') return !world.frozen.includes(JSON.stringify(who))
    throw new Error(`nobody should ask for ${method}`)
  }
  const chain = {
    read: async (id: string, method: string, who?: unknown) => answer(id, method, who),
    readTogether: async (...questions: [string, string][]) => questions.map(([id, method]) => answer(id, method)),
  }
  return { asked, chain: chain as unknown as Chain }
}
/** What Stellar kept of the failed trip: what the pool promised, and what arrived before all of it was undone. */
const trip = (at: Scene, promised: bigint, arrived: bigint): Trip => ({
  moves: [
    { coin: at.pays.id, from: owner, to: at.pool.id, amount: UNIT },
    { coin: at.gets.id, from: at.pool.id, to: owner, amount: arrived },
  ],
  answers: [
    { by: at.pool.id, method: 'quote', value: promised },
    { by: at.pool.id, method: 'swap', value: promised },
  ],
})
const no = (code: number, by: string = guard, seen?: Trip) => new Refused('no', code, by, seen)
const find = (error: unknown, at: Scene, change: (w: World) => void = () => {}) => {
  const world = healthy()
  change(world)
  return whatBroke(network(world).chain, error, at, NOW)
}
const frozen = async (who: string) => JSON.stringify((await import('@orbit/stellar')).address(who))

describe('what Halley says about each way to break the route', () => {
  const cases: [what: string, at: Scene, error: Refused, change: (w: World) => void, place: string, fault: Fault][] = [
    ['Pool A pays 10% less', out, no(16, guard, trip(out, 9_950_000n, 8_955_000n)), () => {}, 'Pool A', 'pays less'],
    ['Pool C pays 10% less', home, no(16, guard, trip(home, 9_950_000n, 8_955_000n)), () => {}, 'Pool C', 'pays less'],
    ['Pool A is emptied', out, no(14), w => (w.holds[poolA] = [10n * UNIT, 10n * UNIT]), 'Pool A', 'empty'],
    ['Pool C is emptied', home, no(14), w => (w.holds[poolC] = [10n * UNIT, 10n * UNIT]), 'Pool C', 'empty'],
    ['Pool A gets a price of its own', out, no(14), w => (w.holds[poolA] = [120_000n * UNIT, 83_333n * UNIT]), 'Pool A', 'off price'],
    ['Pool C gets a price of its own', home, no(14), w => (w.holds[poolC] = [120_000n * UNIT, 83_333n * UNIT]), 'Pool C', 'off price'],
    ['Price 1 stops', out, no(12), w => (w.age[price1] = 2 * DAY), 'Price 1', 'silent'],
    ['Price 2 stops', home, no(12), w => (w.age[price2] = 2 * DAY), 'Price 2', 'silent'],
    ['Price 1 is 5% off', out, no(13), w => (w.price[price1] = 10_500_000n), 'Price 1', 'lies'],
    ['Price 2 is 5% off', home, no(13), w => (w.price[price2] = 9_500_000n), 'Price 2', 'lies'],
  ]
  it.each(cases)('%s', async (_, at, error, change, place, fault) => {
    const finding = await find(error, at, change)
    expect(finding).toMatchObject({ place, fault })
    expect(finding.says).toMatch(/^(Pool|Price) [AC12] /)
    expect(finding.read.length).toBeGreaterThan(0)
  })

  it('tells a frozen pool from a frozen account of ours, in both directions', async () => {
    for (const at of [out, home])
      for (const coin of [at.pays, at.gets]) {
        const [pool, us] = [await frozen(at.pool.id), await frozen(owner)]
        expect(await find(no(11, coin.id), at, w => w.frozen.push(pool))).toMatchObject({ place: at.pool.name, fault: 'frozen' })
        expect(await find(no(11, coin.id), at, w => w.frozen.push(us))).toMatchObject({ place: coin.name, fault: 'frozen' })
        const both = await find(no(11, coin.id), at, w => w.frozen.push(pool, us))
        expect(both).toMatchObject({ place: coin.name, fault: 'frozen' })
        expect(both.says).toContain(at.pool.name)
      }
  })

  it('says by how much a pool cheated, to the hundredth of a percent', async () => {
    for (const cheat of [100n, 101n, 742n, 1_000n, 4_999n]) {
      const promised = 9_950_037n
      const error = no(16, guard, trip(out, promised, promised - (promised * cheat) / 10_000n))
      expect(await find(error, out)).toMatchObject({ short: Number(cheat) })
    }
  })
})

describe('when it cannot tell, it accuses nobody', () => {
  const unsure = { place: null, fault: null }
  it.each([
    ['our connection broke', new NoAnswer('no answer in 15 s'), () => {}],
    ['a coin refused for another reason, such as too little money', no(10, usd), () => {}],
    ['the coin allows both of us again', no(11, usd), () => {}],
    ['the pool itself refused', no(3, poolA), () => {}],
    ['somebody we do not know refused', no(3, contract(99)), () => {}],
    ['less arrived, and there is no record of what was promised', no(16), () => {}],
    ['a price was old, and now both are fresh', no(12), () => {}],
    ['both prices agree with the pools again', no(13), () => {}],
    ['our own rules said no', no(9), () => {}],
    ['both prices are wrong', no(13), (w: World) => (w.price = { [price1]: 9_000_000n, [price2]: 11_000_000n })],
    ['one price changed, and so did a pool', no(13), (w: World) => ([w.price[price1], w.holds[poolA]] = [10_500_000n, [105n, 100n]])],
  ])('%s', async (_, error, change) => {
    const finding = await find(error, out, change)
    expect(finding).toMatchObject(unsure)
    expect(finding.says).toMatch(/^We cannot tell what it is\. ./)
  })

  it('all pools moved together, away from the prices', async () => {
    const moved = (w: World) => (w.holds = { [poolA]: [100n * UNIT, 130n * UNIT], [poolC]: [100n * UNIT, 130n * UNIT] })
    expect(await find(no(14), out, moved)).toMatchObject(unsure)
  })

  it('a question of ours fails while it looks', async () => {
    const chain = {
      read: async () => Promise.reject(new NoAnswer('silence')),
      readTogether: async () => Promise.reject(new NoAnswer('silence')),
    }
    expect(await whatBroke(chain as unknown as Chain, no(14), out, NOW)).toMatchObject(unsure)
  })
})

it('believes the trip itself before anything that is said later', async () => {
  // The liar has already corrected itself when we look. The trip still holds what it said then.
  const seen: Trip = {
    moves: [],
    answers: [
      { by: price1, method: 'latest', value: { price: 10_500_000n, timestamp: BigInt(NOW / 1_000) } },
      { by: price2, method: 'latest', value: { price: UNIT, timestamp: BigInt(NOW / 1_000) } },
      { by: policy, method: 'active_policy', value: [1, { max_feed_age_secs: BigInt(DAY) }] },
    ],
  }
  const { chain, asked } = network(healthy())
  expect(await whatBroke(chain, no(13, guard, seen), out, NOW)).toMatchObject({ place: 'Price 1', fault: 'lies' })
  expect(asked).toEqual(['reserves', 'reserves'])
})
