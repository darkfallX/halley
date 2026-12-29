import { type Chain, address, call, i128, list, struct, u32 } from '@orbit/stellar'
import { AppFault } from './fault.ts'
import type { Journey } from './journey.ts'
import { ONE, USDC, XLM, bestWay, sellExactly, takeDollar, units } from './money.ts'
import { reasonFor } from './trip.ts'
import { worthOf } from './worth.ts'

/** From github.com/blend-capital/blend-utils, testnet.contracts.json. The code is the same as the real pool's. */
export const BLEND = {
  /** Blend's own test dollar. It is not Circle's. */
  dollar: 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU',
  pool: 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF',
  code: 'a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e',
}
/** From Blend's source, pool/src/errors.rs. Both mean that it will not lend. */
const NO_LOAN: Record<number, string> = { 1205: 'not enough is pledged for it', 1207: 'too much of it is lent out already' }
const RATE = 10n ** 12n
const [SUPPLY, WITHDRAW, BORROW] = [0, 1, 4]
type Reserve = { config: { index: number; enabled: boolean; supply_cap: bigint }; data: { b_rate: bigint; b_supply: bigint } }
type Positions = { supply: Record<string, bigint>; collateral: Record<string, bigint>; liabilities: Record<string, bigint> }

const reserve = (chain: Chain) => chain.read(BLEND.pool, 'get_reserve', address(XLM.contract)) as Promise<Reserve>
const positions = (chain: Chain, who: string) => chain.read(BLEND.pool, 'get_positions', address(who)) as Promise<Positions>
/** `from` owns the position, `spender` pays, `to` is paid. All three are the same account, so nothing can go astray. */
const request = (who: string, kind: number, atoms: bigint, coin = XLM.contract) =>
  call(
    BLEND.pool,
    'submit',
    address(who),
    address(who),
    address(who),
    list([struct({ request_type: u32(kind), address: address(coin), amount: i128(atoms) })]),
  )
const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b
const between = (low: bigint, x: bigint, high: bigint) => low <= x && x <= high

/** R04. Lend, look at what we hold, and take all of it back. Nothing is borrowed. */
export const lending: Journey = {
  id: 'R04',
  name: 'Lend it out',
  apps: ['Blend', "Stellar's own exchange"],
  about:
    "The dollar is changed into XLM and lent to Blend's test pool. Part of it is taken back, then the rest, and it becomes a dollar again. Every rounding is checked against Blend's own rate.",
  steps: [
    { name: 'dollar', app: "Stellar's own exchange", what: 'Start with exactly one test dollar' },
    { name: 'change', app: "Stellar's own exchange", what: 'Change it into XLM, because Blend does not take this test dollar' },
    { name: 'look', app: 'Blend', what: 'Check the pool: its code, its rules, and whether there is enough to take back' },
    { name: 'lend', app: 'Blend', what: 'Lend all of it' },
    { name: 'no-debt', app: 'Blend', what: 'Try to borrow a dollar with nothing pledged, and be turned down' },
    { name: 'part', app: 'Blend', what: 'Take 40% of it back' },
    { name: 'rest', app: 'Blend', what: 'Take back everything that is left' },
    { name: 'home', app: "Stellar's own exchange", what: 'Change all of it back into dollars' },
  ],
  async run(trip, kit) {
    const { chain } = trip
    const { who, atoms } = await takeDollar(trip)
    const me = who.publicKey()
    const change = (name: string, from: typeof USDC, to: typeof USDC, amount: bigint) =>
      trip.step(name, async step => {
        const { way, raw } = await bestWay(from, to, { send: amount })
        if (!way) throw new AppFault(`there is no way from ${from.code} to ${to.code}`)
        await step.see({ offered: raw })
        return sellExactly(step, who, from, to, amount, way, await worthOf(kit, from, to, amount))
      })
    const lent = await change('change', USDC, XLM, atoms)
    const part = (lent * 4n) / 10n
    const protectedBy = 'Blend itself, and our own checks before and after. Our guard is for trades, not loans'

    const index = await trip.step('look', async step => {
      const [code, config, xlm, held, mine] = await Promise.all([
        chain.code(BLEND.pool),
        chain.read(BLEND.pool, 'get_config') as Promise<{ status: number }>,
        reserve(chain),
        chain.balance(XLM.contract, BLEND.pool),
        positions(chain, me),
      ])
      const supplied = (xlm.data.b_supply * xlm.data.b_rate) / RATE
      await step.see({ pool: BLEND.pool, canBeTakenBackNow: `${units(held)} XLM`, lentByEveryone: `${units(supplied)} XLM` })
      step.check('the pool runs the code we looked at', BLEND.code, code, 'read')
      step.check('the pool is open (0 or 1)', true, config.status <= 1, 'read')
      step.check('XLM can be lent there', true, xlm.config.enabled && supplied + lent <= xlm.config.supply_cap, 'read')
      step.check('it holds enough to pay us back', true, held >= lent, 'read')
      step.check(
        'our account starts with nothing there',
        0,
        Object.keys({ ...mine.supply, ...mine.collateral, ...mine.liabilities }).length,
        'read',
      )
      return xlm.config.index
    })

    const shares = await trip.step('lend', async step => {
      const before = await reserve(chain)
      await step.see({ rate: before.data.b_rate })
      const { changed } = await step.send({ from: who, call: request(me, SUPPLY, lent), watch: [[me, XLM]], protectedBy })
      const [after, mine] = [await reserve(chain), await positions(chain, me)]
      const got = mine.supply[index]
      if (!got) throw new AppFault('Blend took the XLM and shows no claim for it')
      step.check('XLM lent', units(lent), units(-changed[0]!), 'settled')
      // The rate grows every second, so the right answer lies between the rates just before and just after.
      step.check(
        "our claim is the XLM divided by Blend's rate, rounded down",
        true,
        between((lent * RATE) / after.data.b_rate, got, (lent * RATE) / before.data.b_rate),
        'read',
      )
      step.check('nothing is owed, and nothing is pledged', 0, Object.keys({ ...mine.collateral, ...mine.liabilities }).length, 'read')
      step.note({ claim: `${units(got)} shares`, worth: `${units((got * after.data.b_rate) / RATE)} XLM` })
      return got
    })

    await trip.step('no-debt', async step => {
      const code = await reasonFor(() => chain.simulate(me, request(me, BORROW, ONE, BLEND.dollar)))
      await step.see({ blendSays: `${code}: ${NO_LOAN[Number(code)] ?? 'something we do not know'}` })
      step.check('Blend will not lend to us', true, Number(code) in NO_LOAN, 'simulated')
      await step.refused('Blend itself')
    })

    const left = await trip.step('part', async step => {
      const before = await reserve(chain)
      const { changed } = await step.send({ from: who, call: request(me, WITHDRAW, part), watch: [[me, XLM]], protectedBy })
      const [after, mine] = [await reserve(chain), await positions(chain, me)]
      const [now, used] = [mine.supply[index] ?? 0n, shares - (mine.supply[index] ?? 0n)]
      step.check('XLM taken back', units(part), units(changed[0]!), 'settled')
      step.check(
        "shares used are the XLM divided by Blend's rate, rounded up",
        true,
        between(ceil(part * RATE, after.data.b_rate), used, ceil(part * RATE, before.data.b_rate)),
        'read',
      )
      return now
    })

    const cameBack = await trip.step('rest', async step => {
      const before = await reserve(chain)
      // Asking for more than we have takes exactly what is ours, so no dust stays behind.
      const { changed } = await step.send({ from: who, call: request(me, WITHDRAW, lent * 2n), watch: [[me, XLM]], protectedBy })
      const [after, mine] = [await reserve(chain), await positions(chain, me)]
      const got = changed[0]!
      step.check(
        'the rest is worth exactly its shares, rounded down',
        true,
        between((left * before.data.b_rate) / RATE, got, (left * after.data.b_rate) / RATE),
        'settled',
      )
      step.check('nothing is left in Blend', 0, Object.keys(mine.supply).length, 'read')
      const gained = part + got - lent
      step.note({ cameBack: `${units(part + got)} XLM`, difference: `${gained} of the smallest unit` })
      step.check('we lost no more than rounding', true, gained >= -2n, 'settled')
      return part + got
    })
    trip.handOn(await change('home', XLM, USDC, cameBack))

    trip.limits.push(
      "Blend's test pool lends its own test dollar, not Circle's. So the dollar goes in as XLM.",
      'Test prices are not real prices, so what the dollar became along the way says nothing about profit.',
      "Blend's test pool was open and full today. What happens when withdrawals close is shown by the experiment with our own vault, not here.",
      'The interest over a few seconds is too small to mean anything.',
    )
  },
}
