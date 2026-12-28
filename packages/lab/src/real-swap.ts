import { constantProductOut } from '@orbit/domain'
import { REAL_LOSS } from '@orbit/sdk'
import { address, call, i128, list, u64 } from '@orbit/stellar'
import { UNIT, units } from './bench.ts'
import type { Scenario } from './index.ts'

const [paid, got, minimum, fair] = [REAL_LOSS.paid, REAL_LOSS.got, REAL_LOSS.minimum, REAL_LOSS.fair].map(BigInt) as [
  bigint,
  bigint,
  bigint,
  bigint,
]
const pool = { usd: BigInt(REAL_LOSS.pool.USDC), eur: BigInt(REAL_LOSS.pool.EURC) }
/** What one euro was worth on Stellar's own exchange in those minutes. */
const price = (fair * UNIT) / paid
/** The other place, deep enough to pay a fair price. */
const DEEP = 1_000_000n * UNIT
const DEEP_USD = (DEEP * price) / UNIT

export const realSwap: Scenario = {
  id: 'real-swap',
  title: 'The swap of 24 December, once more',
  fault: "Nothing is broken. It is Soroswap's own code with the same amounts in its pool as on the real network that evening",
  expect: `Without us, the swap pays exactly ${units(got)} again. Our guard refuses it, and finds a fair price next door`,
  touches: "Soroswap's own contracts, set up again on the test network for this experiment alone",
  seconds: 170,
  limits: [
    'The coins are test coins. The code of the pool, the amounts in it, the amount sent and the minimum are those of the real swap.',
    "The fair price is what Stellar's own exchange paid in those minutes, written into two price feeds of ours. The other place is a test pool of ours at that price.",
  ],
  async run(b) {
    const feeds = [await b.feed('price feed 1', price), await b.feed('price feed 2', price)]
    const soroswap = await b.soroswap(pool.usd, pool.eur)
    const other = await b.poolOf('the place next door', DEEP_USD, DEEP)
    const route = await b.route('REAL', feeds, [soroswap.venue, other], true, 50)
    const held = `${pool.usd},${pool.eur}`
    b.check('lab', 'the pool holds what the real one held just before the swap', held, await b.reserves(soroswap.venue), 'read')

    const [small, payer, halley] = await Promise.all([
      b.account('the control account', { eur: UNIT }),
      b.account("the payer's account", { eur: paid }),
      b.account("Halley's account", { eur: paid }),
    ])
    // Asking moves nothing, so the payer still meets the pool exactly as it was.
    await b.answered('control', small, { route, venue: soroswap.venue, amount: UNIT, back: true }, 0, 'One euro through the same pool')
    b.outcome.control = 'One euro may go. The pool is honest, it is only too small for more'
    const order = { route, venue: soroswap.venue, amount: paid, back: true }
    await b.refused('halley', halley, order, 14, `${units(paid)} euros through the same pool`)

    const me = address(payer.publicKey())
    const way = list([address(b.eur), address(b.usd)])
    const until = u64(BigInt(Math.floor(Date.now() / 1_000) + 300))
    const done = await b.chain.send(payer, call(soroswap.router, 'swap_exact_tokens_for_tokens', i128(paid), i128(minimum), way, me, until))
    const { usd } = await b.holds(payer.publicKey())
    b.say(
      'careless',
      'act',
      `The same call as in the real swap, with the payer's own minimum of ${units(minimum)}: received ${units(usd)}`,
      done.hash,
    )
    b.check('careless', 'received as much as in the real swap, to the last digit', units(got), units(usd), 'settled', done.hash)
    b.outcome.careless = `Sent ${units(paid)} euros, received ${units(usd)} dollars. The minimum let it through`

    const { got: safe } = await b.guarded(
      'halley',
      halley,
      { ...order, venue: other },
      constantProductOut(paid, DEEP, DEEP_USD),
      'The same euros through the place next door',
    )
    b.outcome.halley = `Refused the pool, used the place next door, received ${units(safe)} dollars`
  },
}
