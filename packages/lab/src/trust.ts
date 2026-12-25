import { address, bytes, call, i128, list, struct, symbol, u32 } from '@orbit/stellar'
import type { Keypair } from '@stellar/stellar-sdk'
import { type Bench, REASONS, UNIT, codeOf, units } from './bench.ts'
import type { Scenario } from './index.ts'
import { constantProductOut } from '@orbit/domain'

const DEPTH = 1_000_000n
const TEN = 10n * UNIT
/** Long enough for the slowest step here, short enough to wait out. */
const MAX_AGE = 24

/** A treasury with 1,000 test dollars that trusts its own record of laps, signed by 2 of 3 reporters. */
async function treasuryOf(b: Bench, owner: Keypair, maxAge: number) {
  const feeds = [await b.feed('price feed 1'), await b.feed('price feed 2')]
  const pool = await b.pool('pool', DEPTH)
  const route = await b.route('OUT', feeds, [pool])
  const reporters = await Promise.all([b.account('reporter 1'), b.account('reporter 2'), b.account('reporter 3')])
  const registry = await b.create('orbit-registry', 'record of laps', list(reporters.map(r => address(r.publicKey()))), u32(2), u32(17_280))
  const treasury = await b.create(
    'orbit-consumer',
    'treasury',
    address(owner.publicKey()),
    address(b.manifest.guard),
    address(registry),
    u32(maxAge),
  )
  const hand = await b.hand()
  await b.chain.send(hand, call(b.usd, 'transfer', address(hand.publicKey()), address(treasury), i128(1_000n * UNIT)))

  const report = async (home: boolean, upTo: bigint) => {
    const now = await b.chain.ledger()
    const lap = struct({
      route: symbol(route),
      max_amount: i128(upTo),
      health: u32(home ? 1 : 2),
      measured_ledger: u32(now),
      expires_ledger: u32(now + 720),
      digest: xdr32(),
    })
    for (const r of reporters.slice(0, 2)) await b.chain.send(r, call(registry, 'report', address(r.publicKey()), lap))
    return now
  }
  const order = (amount: bigint) => b.order({ owner: treasury, route, venue: pool, amount })
  const out = async (amount: bigint) => {
    const [x, y] = (await b.chain.read(pool, 'reserves')) as [bigint, bigint]
    return constantProductOut(amount, x, y)
  }
  return { treasury, registry, report, order, out, holds: () => b.holds(treasury) }
}
const xdr32 = () => bytes('00'.repeat(32))

export const revokedAgent: Scenario = {
  id: 'revoked-agent',
  title: "An agent's permission is taken away while it is about to trade",
  fault: 'The owner dismisses the agent after it has signed a trade, and before the trade arrives',
  expect: 'The trade is undone and the treasury keeps its money. The owner can still do everything',
  touches: 'A new test treasury, record of laps, pool and price feeds, made for this experiment alone',
  seconds: 190,
  limits: ['The agent here is a plain test account. Passkeys and smart accounts come with the real apps.'],
  async run(b) {
    const [owner, agent] = await Promise.all([b.account('the owner'), b.account('the agent')])
    const t = await treasuryOf(b, owner, 720)
    const trade = async (amount: bigint) => call(t.treasury, 'trade_as_agent', address(agent.publicKey()), await t.order(amount))
    await t.report(true, 1_000n * UNIT)
    const appoint = async () => {
      const mandate = struct({
        agent: address(agent.publicKey()),
        max_amount: i128(100n * UNIT),
        budget_left: i128(500n * UNIT),
        expires_ledger: u32((await b.chain.ledger()) + 720),
      })
      const done = await b.chain.send(owner, call(t.treasury, 'appoint', mandate))
      b.say('lab', 'setup', 'The owner lets the agent trade up to 100 at a time and 500 in total', done.hash)
    }
    await appoint()
    b.check('control', 'over its limit: refused with code', 8, await b.codeFor(agent, await trade(101n * UNIT), 8), 'simulated')
    const wanted = await t.out(TEN)
    const done = await b.chain.send(agent, await trade(TEN))
    b.say('control', 'act', 'With permission, the agent trades 10', done.hash)
    const { usd, eur } = await t.holds()
    b.check(
      'control',
      'the treasury paid 10 and received',
      `${units(990n * UNIT)} left, ${units(wanted)}`,
      `${units(usd)} left, ${units(eur)}`,
      'settled',
      done.hash,
    )
    b.outcome.control = `With permission: traded 10, received ${units(eur)}`

    const signed = await b.signed(agent, await trade(TEN))
    b.say('halley', 'act', 'The agent signs another trade of 10')
    const fired = await b.chain.send(owner, call(t.treasury, 'dismiss'))
    b.say('lab', 'fault', 'The owner takes the permission away', fired.hash)
    await b.undone('halley', signed, t.holds, "The agent's trade", 19)
    const own = await b.chain.send(owner, call(t.treasury, 'withdraw', address(b.usd), address(owner.publicKey()), i128(TEN)))
    b.say('halley', 'act', 'The owner takes 10 out', own.hash)
    b.check(
      'halley',
      'the owner still has full control: received',
      units(TEN),
      units((await b.holds(owner.publicKey())).usd),
      'settled',
      own.hash,
    )

    await appoint()
    b.check(
      'halley',
      'with a new permission, the same trade: refused with code',
      0,
      await b.codeFor(agent, await trade(TEN), 0),
      'simulated',
    )
    b.outcome.halley = 'The trade was undone, nothing left the treasury, and the owner was not affected'
  },
}

export const worriedTreasury: Scenario = {
  id: 'worried-treasury',
  title: "Another contract relies on Halley's word",
  fault: 'The dollar gets stuck. Later, no new laps are reported at all',
  expect: 'The treasury stops only new trades, and says why. Withdrawals keep working. It trades again when the dollar is home',
  touches: 'A new test treasury, record of laps, pool and price feeds, made for this experiment alone',
  seconds: 420,
  limits: ["We hold all the reporters' keys here, so this is one party's word. The laps reported are made up for the test."],
  async run(b) {
    const owner = await b.account('the owner')
    const t = await treasuryOf(b, owner, MAX_AGE)
    const ask = async (arm: 'control' | 'halley', amount: bigint, code: number, text: string) => {
      const before = await t.holds()
      const order = await t.order(amount)
      const wanted = code ? 0n : await t.out(amount)
      const done = await b.chain.send(owner, call(t.treasury, 'trade', order))
      const after = await t.holds()
      const said = b.inTime(code, codeOf(done))
      b.say(arm, 'act', `${text}: ${said ? `refused with code ${said} (${REASONS[said]})` : 'traded'}`, done.hash)
      b.check(arm, `${text}: code`, code, said, code ? 'recorded refusal' : 'settled', done.hash)
      b.check(
        arm,
        `${text}: the treasury paid and received`,
        `${units(code ? 0n : amount)}, ${units(wanted)}`,
        `${units(before.usd - after.usd)}, ${units(after.eur - before.eur)}`,
        'read',
      )
    }
    await ask('halley', TEN, 21, 'Before any lap is reported')
    await t.report(true, 100n * UNIT)
    b.say('lab', 'setup', 'Two of three reporters say a lap of up to 100 came home')
    await ask('control', TEN, 0, 'With the dollar home')
    await ask('halley', 101n * UNIT, 24, 'More than the lap covered')
    b.outcome.control = 'With the dollar home: traded 10'

    await t.report(false, 100n * UNIT)
    b.say('lab', 'fault', 'Two of three reporters say the dollar is stuck')
    await ask('halley', TEN, 23, 'With the dollar stuck')
    const own = await b.chain.send(owner, call(t.treasury, 'withdraw', address(b.usd), address(owner.publicKey()), i128(TEN)))
    b.say('halley', 'act', 'The owner takes 10 out while trades are stopped', own.hash)
    b.check('halley', 'withdrawals still work: received', units(TEN), units((await b.holds(owner.publicKey())).usd), 'settled', own.hash)

    const measured = await t.report(true, 100n * UNIT)
    b.say('lab', 'restore', 'The reporters say the dollar is home again')
    await ask('halley', TEN, 0, 'With the dollar home again')
    b.say('lab', 'fault', 'No more laps are reported')
    while ((await b.chain.ledger()) <= measured + MAX_AGE) await new Promise(done => setTimeout(done, 2_500))
    await ask('halley', TEN, 22, `After ${MAX_AGE} ledgers without news`)
    await t.report(true, 100n * UNIT)
    b.say('lab', 'restore', 'Laps are reported again')
    b.check(
      'halley',
      'once laps are back, the same trade: refused with code',
      0,
      await b.codeFor(owner, call(t.treasury, 'trade', await t.order(TEN)), 0),
      'simulated',
    )
    b.outcome.halley = 'Stopped new trades when there was no lap, a stuck one, a small one or an old one. Withdrawals always worked'
  },
}
