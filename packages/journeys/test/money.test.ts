import { Asset, Keypair, Operation, type xdr } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { TESTNET } from '@orbit/stellar'
import { AppFault } from '../src/fault.ts'
import { EURC, ONE, USDC, XLM, amount, bestWay, buyExactly, coinId, readiness, sellExactly, takeDollar, units } from '../src/money.ts'
import type { Step, Trip } from '../src/trip.ts'

const who = Keypair.random()
const me = who.publicKey()
let asked: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  asked = []
})
/** Stellar's public record, saying only this. A null is an honest "no such thing". */
const record = (say: (path: string) => unknown) =>
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    const said = say(new URL(url).pathname)
    return new Response(JSON.stringify(said), { status: said === null ? 404 : 200 })
  })
type Hop = { asset_type: string; asset_code?: string; asset_issuer?: string }
const eurc: Hop = { asset_type: 'credit_alphanum4', asset_code: 'EURC', asset_issuer: EURC.issuer! }
const native: Hop = { asset_type: 'native' }
const offers = (...ways: [send: string, receive: string, path?: Hop[]][]) =>
  record(() => ({
    _embedded: { records: ways.map(([source_amount, destination_amount, path = []]) => ({ source_amount, destination_amount, path })) },
  }))

/** A step that notes what it was asked to send, and says that this is what changed. */
function fakeStep(...changed: bigint[]) {
  const seen: { sent: Parameters<Step['send']>[0][]; checks: [string, string, string, string][]; facts: Record<string, unknown> } = {
    sent: [],
    checks: [],
    facts: {},
  }
  const step = {
    see: async (facts: object) => void Object.assign(seen.facts, facts),
    note: (facts: object) => void Object.assign(seen.facts, facts),
    send: async (order: Parameters<Step['send']>[0]) => (seen.sent.push(order), { changed }),
    check: (what: string, expected: unknown, found: unknown, proof: string) => {
      seen.checks.push([what, String(expected), String(found), proof])
      if (String(expected) !== String(found)) throw new AppFault(what)
    },
  }
  return { step: step as unknown as Step, seen }
}
const only = (operations: xdr.Operation[] | undefined) => {
  expect(operations).toHaveLength(1)
  return Operation.fromXDRObject(operations![0]!) as unknown as Record<string, unknown> & { path: Asset[] }
}

it('writes amounts the way Stellar and people read them', () => {
  expect([units(ONE), units(12_000_000n), units(0n), units(100n * ONE), units(1n)]).toEqual(['1', '1.2', '0', '100', '0.0000001'])
  expect(amount(ONE)).toBe('1.0000000')
  expect([coinId(XLM), coinId(USDC)]).toEqual(['XLM', `USDC:${USDC.issuer}`])
  expect(USDC.contract).toBe(new Asset('USDC', USDC.issuer!).contractId(TESTNET.passphrase))
})

it('buys the exact amount from the cheapest seller, and signs for at most 1% more', async () => {
  offers(['9.0000000', '1.0000000'], ['8.0000000', '1.0000000', [eurc]], ['8.5000000', '1.0000000'])
  const { step, seen } = fakeStep(-80_000_000n, ONE)
  expect(await buyExactly(step, who, USDC, ONE)).toBe(-80_000_000n)
  expect(asked).toEqual([
    `${TESTNET.horizon}/paths/strict-receive?source_assets=native&destination_asset_type=credit_alphanum4&destination_asset_code=USDC&destination_asset_issuer=${USDC.issuer}&destination_amount=1.0000000`,
  ])
  const [order] = seen.sent
  const buy = only(order!.classic)
  expect(buy).toMatchObject({ type: 'pathPaymentStrictReceive', sendMax: '8.0800001', destination: me, destAmount: '1.0000000' })
  expect([buy.sendAsset, buy.destAsset, buy.path].map(String)).toEqual(['native', coinId(USDC), coinId(EURC)])
  expect([order!.from, order!.watch]).toEqual([
    who,
    [
      [me, XLM],
      [me, USDC],
    ],
  ])
  expect(seen.facts).toMatchObject({ way: 'XLM > EURC > USDC', estimate: '8 XLM', atMost: '8.0800001 XLM' })
  expect(seen.checks).toEqual([['USDC received', '1', '1', 'settled']])
})

it('stops when less arrives than was bought, or when nobody sells', async () => {
  offers(['8.0000000', '1.0000000'])
  await expect(buyExactly(fakeStep(-1n, ONE - 1n).step, who, USDC, ONE)).rejects.toThrow('USDC received')
  offers()
  const { step, seen } = fakeStep()
  await expect(buyExactly(step, who, USDC, ONE)).rejects.toThrow("nobody on Stellar's test exchange sells USDC")
  record(() => null)
  await expect(buyExactly(step, who, USDC, ONE)).rejects.toBeInstanceOf(AppFault)
  expect(seen.sent).toEqual([])
})

it('takes over a dollar only when all of it is really there', async () => {
  const take = async (held: bigint) => {
    const { step, seen } = fakeStep()
    const arrived: [string, bigint][] = []
    const trip = {
      dollar: { account: who, atoms: ONE },
      chain: { fund: async () => {}, sendClassic: async () => {}, balance: async () => held },
      step: (_name: string, work: (s: Step) => Promise<unknown>) => work(step),
      arrived: (...what: [string, bigint]) => arrived.push(what),
    }
    return { taken: await takeDollar(trip as unknown as Trip).catch((e: Error) => e), arrived, seen }
  }
  const short = await take(ONE - 1n)
  expect([short.taken, short.arrived]).toEqual([new AppFault('the dollar from the trip before is here'), []])
  // Whatever lay there before is not part of the dollar.
  const { taken, arrived, seen } = await take(3n * ONE)
  expect([taken, arrived]).toEqual([{ who, atoms: ONE }, [[me, ONE]]])
  expect(seen.facts).toMatchObject({ handedOver: '1 USDC', setAsideEarlier: '2 USDC' })
})

const way = (receive: bigint) => ({ send: ONE, receive, through: [Asset.native()], names: 'USDC > XLM > EURC' })
it('sells the exact amount, and puts the smallest it accepts inside the payment', async () => {
  const { step, seen } = fakeStep(-ONE, 9_900_000n)
  // 99% of the estimate is the last amount that may arrive.
  expect(await sellExactly(step, who, USDC, EURC, ONE, way(ONE))).toBe(9_900_000n)
  const [order] = seen.sent
  const sale = only(order!.classic)
  expect(sale).toMatchObject({ type: 'pathPaymentStrictSend', sendAmount: '1.0000000', destination: me, destMin: '0.9900000' })
  expect([sale.sendAsset, sale.destAsset, sale.path].map(String)).toEqual([coinId(USDC), coinId(EURC), 'native'])
  expect([order!.from, order!.watch]).toEqual([
    who,
    [
      [me, USDC],
      [me, EURC],
    ],
  ])
  expect(seen.facts).toMatchObject({ estimate: '1 EURC', atLeast: '0.99 EURC' })
  expect(seen.checks).toEqual([
    ['USDC sent', '1', '1', 'settled'],
    ['at least the smallest amount arrived', 'true', 'true', 'settled'],
  ])
})

it('takes the least from what the money is worth outside, when the offer is far above that', async () => {
  const signed = async (offer: bigint, worth: bigint | null) => {
    const { step, seen } = fakeStep(-ONE, 100n * ONE)
    await sellExactly(step, who, USDC, EURC, ONE, way(offer), worth)
    return only(seen.sent[0]!.classic).destMin
  }
  // A test market offers 13.8 for something worth 1. It may fall a long way before the trade is a bad one.
  expect(await signed(138_000_000n, ONE)).toBe('0.9700000')
  // An offer close to the real price keeps its own limit, and so does one that nobody could compare.
  expect(await signed(9_750_000n, ONE)).toBe('0.9652500')
  expect(await signed(138_000_000n, null)).toBe('13.6620000')
})

it('never calls a sale good that sent another amount or brought too little', async () => {
  await expect(sellExactly(fakeStep(-ONE, 9_899_999n).step, who, USDC, EURC, ONE, way(ONE))).rejects.toThrow('at least the smallest')
  await expect(sellExactly(fakeStep(-ONE - 1n, ONE).step, who, USDC, EURC, ONE, way(ONE))).rejects.toThrow('USDC sent')
  // For a crumb, 99% rounds down to nothing. We still never accept nothing.
  const { step, seen } = fakeStep(-ONE, 1n)
  await sellExactly(step, who, USDC, EURC, ONE, way(1n))
  expect(only(seen.sent[0]!.classic).destMin).toBe('0.0000001')
})

it('finds the best of the ways that Stellar can really take', async () => {
  const six = Array.from({ length: 6 }, () => native)
  offers(['1.0000000', '2.0000000'], ['1.0000000', '9.0000000', six], ['1.0000000', '3.0000000', six.slice(1)], ['0.0000000', '8.0000000'])
  const sell = await bestWay(USDC, XLM, { send: ONE })
  expect(sell.way).toMatchObject({ send: ONE, receive: 3n * ONE, names: 'USDC > XLM > XLM > XLM > XLM > XLM > XLM' })
  expect(sell.raw).toHaveLength(4)
  expect(asked[0]).toBe(
    `${TESTNET.horizon}/paths/strict-send?source_asset_type=credit_alphanum4&source_asset_code=USDC&source_asset_issuer=${USDC.issuer}&source_amount=1.0000000&destination_assets=native`,
  )
  offers(['1.0000000', '0.0000000'])
  expect((await bestWay(USDC, EURC, { send: ONE })).way).toBeNull()
  expect(asked[1]).toContain(`&destination_assets=${coinId(EURC)}`)
  // A name longer than four letters is another kind of coin to Stellar.
  await bestWay(XLM, { code: 'LONGER', issuer: me, contract: '' }, { receive: ONE })
  expect(asked[2]).toContain('source_assets=native&destination_asset_type=credit_alphanum12&destination_asset_code=LONGER')
})

it('knows what an account can hold, what it has on offer and what it can spend', async () => {
  const line = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC.issuer, balance: '5.0000000', is_authorized: true }
  const look = (balances: object[], open: unknown[] = [], to = USDC) => {
    record(path =>
      path.endsWith('/offers') ? { _embedded: { records: open } } : { balances, subentry_count: 3, num_sponsoring: 2, num_sponsored: 1 },
    )
    return readiness(me, to)
  }
  const xlm = { asset_type: 'native', balance: '10.0000000' }
  // Half an XLM stays for each of 2 + 3 + 2 - 1 things.
  expect(await look([line, xlm])).toEqual({ canHold: true, ownOffers: 0, freeXlm: 7n * ONE })
  expect(await look([{ ...xlm, selling_liabilities: '2.0000000' }], [{}])).toEqual({ canHold: false, ownOffers: 1, freeXlm: 5n * ONE })
  expect((await look([xlm, { ...line, is_authorized: false }])).canHold).toBe(false)
  expect((await look([xlm, { ...line, asset_issuer: me }])).canHold).toBe(false)
  expect((await look([xlm], [], XLM)).canHold).toBe(true)
  record(() => null)
  await expect(readiness(me, USDC)).rejects.toThrow(`Horizon does not know ${me} yet`)
})
