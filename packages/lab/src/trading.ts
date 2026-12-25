import { constantProductOut } from '@orbit/domain'
import { confirm } from '@orbit/mirror'
import type { PaperState } from '@orbit/sdk'
import { Refused, TESTNET, address, call, connect, i128, u32 } from '@orbit/stellar'
import { rpc } from '@stellar/stellar-sdk'
import { type Bench, REASONS, UNIT, units } from './bench.ts'
import type { Scenario } from './index.ts'

const DEPTH = 100_000n
const DEEP = 1_000_000n
const from = (amount: bigint, depth: bigint) => constantProductOut(amount * UNIT, depth * UNIT, depth * UNIT)
const TOUCHES = 'New test pools and price feeds, made for this experiment alone'

export const smallVersusLarge: Scenario = {
  id: 'small-versus-large',
  title: 'A dollar gets through. Does ten thousand?',
  fault: 'Nothing is broken. The pool is simply too small for the larger trade',
  expect: '1 is allowed. 10,000 is refused in the small pool, then allowed in the deep one after a new approval',
  touches: TOUCHES,
  seconds: 140,
  limits: [
    'The pools and their prices are ours, so this shows the rule working and not what a real market would do.',
    'A slippage limit does not help here, because the price quoted is already the bad one.',
  ],
  async run(b) {
    const feeds = [await b.feed('price feed 1'), await b.feed('price feed 2')]
    const pools = {
      control: await b.pool('small pool for the control', DEPTH),
      careless: await b.pool('small pool for the careless trader', DEPTH),
      halley: await b.pool('small pool for Halley', DEPTH),
    }
    const deep = await b.pool('deep pool', DEEP)
    const route = await b.route('OUT', feeds, [pools.control, pools.halley, deep])
    const start = `${DEPTH * UNIT},${DEPTH * UNIT}`
    for (const [arm, pool] of Object.entries(pools))
      b.check(arm as keyof typeof pools, 'starts with the same amounts in its pool', start, await b.reserves(pool), 'read')

    const [small, careless, halley] = await Promise.all([
      b.account('the control account', { usd: UNIT }),
      b.account('the careless account', { usd: 10_000n * UNIT }),
      b.account("Halley's account", { usd: 10_000n * UNIT }),
    ])
    const one = await b.guarded(
      'control',
      small,
      { route, venue: pools.control, amount: UNIT },
      from(1n, DEPTH),
      'One dollar through the small pool',
    )
    b.outcome.control = `Sent 1, received ${units(one.got)}`

    const done = await b.careless(careless, pools.careless, 10_000n * UNIT)
    const { eur } = await b.holds(careless.publicKey())
    b.say('careless', 'act', `Ten thousand through the small pool, with the usual 0.5% slippage limit: received ${units(eur)}`, done.hash)
    b.check(
      'careless',
      'ten thousand with a 0.5% slippage limit: amount received',
      units(from(10_000n, DEPTH)),
      units(eur),
      'settled',
      done.hash,
    )
    b.outcome.careless = `Sent 10,000, received ${units(eur)}`

    await b.refused('halley', halley, { route, venue: pools.halley, amount: 10_000n * UNIT }, 14, 'Ten thousand through the small pool')
    const other = await b.guarded(
      'halley',
      halley,
      { route, venue: deep, amount: 10_000n * UNIT },
      from(10_000n, DEEP),
      'Ten thousand through the deep pool instead',
    )
    b.outcome.halley = `Refused the small pool, used the deep one, received ${units(other.got)}`
  },
}

export const poorExecution: Scenario = {
  id: 'poor-execution',
  title: 'An exchange promises one price and pays another',
  fault: 'The pool quotes fairly, then hands over 10% less',
  expect: 'The careless trader is paid short. The guarded trade is undone completely, on Stellar',
  touches: TOUCHES,
  seconds: 180,
  limits: [
    'The trade had to be signed before the pool was broken. Otherwise the check beforehand refuses it, and nothing reaches Stellar at all.',
  ],
  async run(b) {
    const feeds = [await b.feed('price feed 1'), await b.feed('price feed 2')]
    const pools = {
      control: await b.pool('honest pool', DEPTH),
      careless: await b.pool('dishonest pool for the careless trader', DEPTH),
      halley: await b.pool('dishonest pool for Halley', DEPTH),
    }
    const route = await b.route('OUT', feeds, [pools.control, pools.halley])
    const [control, careless, halley] = await Promise.all([
      b.account('the control account', { usd: 100n * UNIT }),
      b.account('the careless account', { usd: 100n * UNIT }),
      b.account("Halley's account", { usd: 100n * UNIT }),
    ])
    const amount = 100n * UNIT
    const fair = from(100n, DEPTH)

    const good = await b.guarded('control', control, { route, venue: pools.control, amount }, fair, 'A hundred through the honest pool')
    b.outcome.control = `Sent 100, received ${units(good.got)}`

    await b.break(pools.careless, 'set_short_delivery', [u32(1_000)], "The careless trader's pool now pays 10% less than it says")
    // The pool agrees to the limit, and still pays less.
    const done = await b.careless(careless, pools.careless, amount)
    const { eur } = await b.holds(careless.publicKey())
    b.say('careless', 'act', `Was quoted ${units(fair)}, allowed 0.5% less, and received ${units(eur)}`, done.hash)
    b.check('careless', 'amount received', units((fair * 9_000n) / 10_000n), units(eur), 'settled', done.hash)
    b.outcome.careless = `Was promised ${units(fair)}, received ${units(eur)}`

    const order = await b.order({ owner: halley.publicKey(), route, venue: pools.halley, amount })
    const trade = call(b.manifest.guard, 'execute_exact_in', order)
    const signed = await b.signed(halley, trade)
    b.say('halley', 'act', 'Checked the pool, found it fair, and signed the trade')
    await b.break(pools.halley, 'set_short_delivery', [u32(1_000)], "Halley's pool now does the same")
    await b.undone(
      'halley',
      signed,
      async () => [
        await b.holds(halley.publicKey()),
        await b.reserves(pools.halley),
        await b.chain.read(b.manifest.guard, 'next_nonce', address(halley.publicKey())),
      ],
      'The signed trade',
      16,
    )
    b.check('halley', 'asking again, before sending anything: refused with code', 16, await b.codeFor(halley, trade, 16), 'simulated')

    await b.restore(pools.halley, 'set_short_delivery', [u32(0)], 'The pool is honest again')
    const again = await b.guarded('halley', halley, { route, venue: pools.halley, amount }, fair, 'A new order, once the pool is honest')
    b.outcome.halley = `The short payment was undone and the 100 stayed put. After the repair, received ${units(again.got)}`
  },
}

export const badPrices: Scenario = {
  id: 'bad-prices',
  title: 'One price is late, then the prices disagree',
  fault: 'One of two price feeds stops for 2 minutes, then comes back 5% higher',
  expect: 'New trades stop both times. Three good looks in a row are needed before all is called well again',
  touches: TOUCHES,
  seconds: 340,
  limits: ['We run both feeds, so this does not show that two real sources would be independent.'],
  async run(b) {
    const [steady1, steady2, first, second] = [
      await b.feed('control feed 1'),
      await b.feed('control feed 2'),
      await b.feed('price feed 1'),
      await b.feed('price feed 2'),
    ]
    const [calm, pool] = [await b.pool('control pool', DEPTH), await b.pool('pool', DEPTH)]
    const [calmRoute, route] = [await b.route('CALM', [steady1!, steady2!], [calm]), await b.route('OUT', [first!, second!], [pool])]
    const [control, halley] = await Promise.all([
      b.account('the control account', { usd: 10n * UNIT }),
      b.account("Halley's account", { usd: 20n * UNIT }),
    ])
    const trade = { route, venue: pool, amount: 10n * UNIT }

    // What a public status would show, using the same rule as the real watcher: 2 bad looks turn it bad, 3 good ones turn it good.
    const seen: PaperState[] = []
    const look = async (wanted = 0) => {
      const order = await b.order({ ...trade, owner: halley.publicKey() })
      const code = await b.codeFor(halley, call(b.manifest.guard, 'preview', order), wanted)
      seen.push(code ? 'unavailable' : 'healthy')
      return confirm(seen)
    }
    for (let i = 0; i < 3; i++) await look()
    b.check('halley', 'status before anything happens', 'good', confirm(seen), 'simulated')

    await b.price(second!, UNIT, 120, 'Feed 2 stops. Its last price is 2 minutes old', 'fault')
    await b.refused('halley', halley, trade, 12, 'A trade with one late price')
    await look(12)
    b.check('halley', 'status after the second bad look', 'bad', await look(12), 'simulated')

    await b.price(second!, (UNIT * 105n) / 100n, 0, 'Feed 2 is back, but says 1.05 while feed 1 says 1.00', 'fault')
    await b.refused('halley', halley, trade, 13, 'A trade while the prices disagree')

    const calmTrade = await b.guarded(
      'control',
      control,
      { route: calmRoute, venue: calm, amount: 10n * UNIT },
      from(10n, DEPTH),
      'The same trade with healthy prices',
    )
    b.outcome.control = `Healthy prices the whole time: sent 10, received ${units(calmTrade.got)}`

    await b.price(second!, UNIT, 0, 'Feed 2 agrees again', 'restore')
    b.check('halley', 'status after one good look', 'bad', await look(), 'simulated')
    await look()
    b.check('halley', 'status after three good looks', 'good', await look(), 'simulated')
    const done = await b.guarded('halley', halley, trade, from(10n, DEPTH), 'The trade, once the prices agree')
    b.outcome.halley = `Refused twice while the prices could not be trusted. Afterwards sent 10, received ${units(done.got)}`
  },
}

export const shrinkingPool: Scenario = {
  id: 'shrinking-pool',
  title: 'The money leaves the exchange just before the trade',
  fault: '90% of the pool is withdrawn after the trade was checked and signed',
  expect: 'The careless trader takes a bad price. The guarded trade is undone, and an old approval can never be used again',
  touches: TOUCHES,
  seconds: 230,
  limits: [
    'Here the pool shrank between two of our own transactions. A real one could shrink in the same second.',
    'A careless trader who had signed before the pool shrank would have been saved by an ordinary 0.5% slippage limit. This one asked for the price afterwards, so the limit did not help.',
  ],
  async run(b) {
    const feeds = [await b.feed('price feed 1'), await b.feed('price feed 2')]
    const pools = {
      control: await b.pool('steady pool', DEPTH),
      careless: await b.pool('shrinking pool for the careless trader', DEPTH),
      halley: await b.pool('shrinking pool for Halley', DEPTH),
    }
    const deep = await b.pool('deep pool', DEEP)
    const route = await b.route('OUT', feeds, [pools.control, pools.halley, deep])
    const amount = 1_000n * UNIT
    const [control, careless, halley] = await Promise.all([
      b.account('the control account', { usd: amount }),
      b.account('the careless account', { usd: amount }),
      b.account("Halley's account", { usd: 2n * amount }),
    ])
    const steady = await b.guarded(
      'control',
      control,
      { route, venue: pools.control, amount },
      from(1_000n, DEPTH),
      'A thousand through the steady pool',
    )
    b.outcome.control = `Sent 1,000, received ${units(steady.got)}`

    await b.break(pools.careless, 'drain', [u32(9_000)], "90% of the careless trader's pool is withdrawn")
    const done = await b.careless(careless, pools.careless, amount)
    const { eur } = await b.holds(careless.publicKey())
    b.say('careless', 'act', `Asked for the price, allowed 0.5% less, and traded: received ${units(eur)}`, done.hash)
    b.check('careless', 'amount received', units(from(1_000n, DEPTH / 10n)), units(eur), 'settled', done.hash)
    b.outcome.careless = `Sent 1,000, received ${units(eur)}`

    const order = await b.order({ owner: halley.publicKey(), route, venue: pools.halley, amount })
    const signed = await b.signed(halley, call(b.manifest.guard, 'execute_exact_in', order))
    b.say('halley', 'act', 'Checked the pool, found it deep enough, and signed the trade')
    await b.break(pools.halley, 'drain', [u32(9_000)], "90% of Halley's pool is withdrawn")
    const state = async () => [await b.holds(halley.publicKey()), await b.reserves(pools.halley)]
    await b.undone('halley', signed, state, 'The signed trade', 14)
    await b.refused('halley', halley, { route, venue: pools.halley, amount }, 14, 'Asking again about the shrunken pool')

    const fresh = await b.order({ owner: halley.publicKey(), route, venue: deep, amount })
    const through = await b.signed(halley, call(b.manifest.guard, 'execute_exact_in', fresh))
    const paid = await b.chain.submit(through)
    const after = await b.holds(halley.publicKey())
    b.say('halley', 'act', `A new approval for the deep pool: received ${units(after.eur)}`, through.hash)
    b.check('halley', 'the deep pool: amount received', units(from(1_000n, DEEP)), units(after.eur), 'settled', through.hash)
    b.check('halley', 'the deep pool: result on Stellar', 'success', paid.status, 'settled', through.hash)

    // The network either recognises it or says its turn has passed. Both are fine, as long as nothing moves.
    await b.chain.submit(through).catch((error: unknown) => {
      if (!(error instanceof Refused)) throw error
    })
    b.check(
      'halley',
      'sending the same signed trade again changes nothing',
      JSON.stringify([units(after.usd), units(after.eur)]),
      JSON.stringify(Object.values(await b.holds(halley.publicKey())).map(units)),
      'read',
    )
    b.check(
      'halley',
      'signing that old order again: refused with code',
      2,
      await b.codeFor(halley, call(b.manifest.guard, 'execute_exact_in', fresh), 2),
      'simulated',
    )
    await b.restore(
      pools.halley,
      'deposit',
      [i128((DEPTH * UNIT * 9n) / 10n), i128((DEPTH * UNIT * 9n) / 10n)],
      'The money comes back to the pool',
    )
    b.check(
      'halley',
      'after it comes back, the small pool: refused with code',
      0,
      await b.codeFor(
        halley,
        call(b.manifest.guard, 'preview', await b.order({ owner: halley.publicKey(), route, venue: pools.halley, amount })),
        0,
      ),
      'simulated',
    )
    b.outcome.halley = `The signed trade was undone. Used the deep pool instead and received ${units(after.eur)}`
  },
}

export const everythingAtOnce: Scenario = {
  id: 'everything-at-once',
  title: 'Three things break at the same time',
  fault: 'A late price, a drained pool, and our own connection to the network cut',
  expect: 'Each fault is blamed on the right thing, one at a time, and our own fault is never blamed on an exchange',
  touches: `${TOUCHES}. Our connection is cut only inside this experiment`,
  seconds: 190,
  limits: [
    'The cut connection is a real failed connection, but to an address where nothing is listening. Transactions still went through one that works.',
  ],
  async run(b) {
    const [first, second] = [await b.feed('price feed 1'), await b.feed('price feed 2')]
    const [drained, deep] = [await b.pool('pool that will be drained', DEPTH), await b.pool('deep pool', DEEP)]
    const route = await b.route('OUT', [first, second], [drained, deep])
    const amount = 1_000n * UNIT
    const halley = await b.account("Halley's account", { usd: 2n * amount })
    const working = await b.guarded(
      'control',
      halley,
      { route, venue: drained, amount },
      from(1_000n, DEPTH),
      'A thousand before anything breaks',
    )
    b.outcome.control = `Before the faults: sent 1,000, received ${units(working.got)}`

    await b.price(second, UNIT, 120, 'Feed 2 stops', 'fault')
    await b.break(drained, 'drain', [u32(9_000)], '90% of one pool is withdrawn')
    b.say('lab', 'fault', 'Our connection to the network is cut')
    const places = { 'the drained pool': drained, 'the deep pool': deep }
    const cut = new rpc.Server('http://127.0.0.1:9', { allowHttp: true })

    /** Asks about each pool and says whose problem it is. `late` is while the prices are late on purpose. */
    const ask = async (read: (order: Awaited<ReturnType<Bench['order']>>) => Promise<unknown>, late = false) => {
      const verdicts: string[] = []
      for (const [name, venue] of Object.entries(places)) {
        const order = await b.order({ owner: halley.publicKey(), route, venue, amount })
        verdicts.push(
          await read(order).then(
            () => `${name} is fine`,
            error =>
              error instanceof Refused && error.code
                ? b.inTime(late ? 12 : 0, error.code) === 12
                  ? `we cannot tell about ${name}: ${REASONS[12]}`
                  : `${name}: ${REASONS[error.code]}`
                : `we cannot tell about ${name}: our connection failed`,
          ),
        )
      }
      return verdicts.join('. ')
    }
    const through = (chain: Bench['chain']) => async (order: Awaited<ReturnType<Bench['order']>>) => {
      // Its answer only counts once it has seen what we changed.
      chain.notBefore(b.chain.seen)
      return chain.read(b.manifest.guard, 'preview', order)
    }

    const blind = await ask(async () => cut.getLatestLedger())
    b.say('halley', 'see', blind)
    b.check(
      'halley',
      'with all three faults',
      'we cannot tell about the drained pool: our connection failed. we cannot tell about the deep pool: our connection failed',
      blind,
      'our program',
    )

    const main = String(b.chain.server.serverURL)
    const spare = main.includes(new URL(TESTNET.rpc).host) ? TESTNET.backupRpc : TESTNET.rpc
    const backup = await connect(spare)
    b.say('halley', 'see', `Switched to another provider, ${new URL(spare).host}`)
    const late = await ask(through(backup), true)
    b.say('halley', 'see', late)
    b.check(
      'halley',
      'after switching provider',
      `we cannot tell about the drained pool: ${REASONS[12]}. we cannot tell about the deep pool: ${REASONS[12]}`,
      late,
      'simulated',
    )
    await b.refused('halley', halley, { route, venue: deep, amount }, 12, 'Even the deep pool, without prices')

    await b.price(second, UNIT, 0, 'Feed 2 is back', 'restore')
    const one = await ask(through(backup))
    b.say('halley', 'see', one)
    b.check(
      'halley',
      'once prices are back, only the drained pool is blamed',
      `the drained pool: ${REASONS[14]}. the deep pool is fine`,
      one,
      'simulated',
    )
    await b.refused('halley', halley, { route, venue: drained, amount }, 14, 'The drained pool')
    const other = await b.guarded('halley', halley, { route, venue: deep, amount }, from(1_000n, DEEP), 'The deep pool')

    const [x, y] = (await b.chain.read(drained, 'reserves')) as [bigint, bigint]
    await b.restore(drained, 'deposit', [i128(DEPTH * UNIT - x), i128(DEPTH * UNIT - y)], 'The money comes back to the pool')
    b.say('lab', 'restore', 'Our connection works again')
    const well = await ask(through(b.chain))
    b.check('halley', 'after every repair', 'the drained pool is fine. the deep pool is fine', well, 'simulated')
    b.outcome.halley = `Named our connection, then the prices, then the one drained pool. Used the deep pool and received ${units(other.got)}`
  },
}
