import { randomBytes } from 'node:crypto'
import { createServer, get } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { type StepState, canMoveStep, sha256 } from '@orbit/domain'
import type { Arm } from '@orbit/sdk'
import { address, bytes, call, i128, u64 } from '@orbit/stellar'
import { xdr } from '@stellar/stellar-sdk'
import { type Bench, UNIT, plain, units } from './bench.ts'
import type { Scenario } from './index.ts'

/** Follows one step with the same rules as a real lap, so nothing can be called home before it is. */
function follow(b: Bench, arm: Arm) {
  let state: StepState = 'CONFIRMED'
  return {
    get state() {
      return state
    },
    to(next: StepState, text: string) {
      if (!canMoveStep(state, next)) throw new Error(`a step cannot go from ${state} to ${next}`)
      state = next
      b.say(arm, 'see', text)
    },
  }
}
const TEN = 10n * UNIT

export const lockedSavings: Scenario = {
  id: 'locked-savings',
  title: 'The savings pool will not give the money back yet',
  fault: 'Withdrawals are closed after the money went in',
  expect: 'The money is shown as still owed. It is not called home, and not called lost. When withdrawals open, it comes back',
  touches: 'Two new test vaults, made for this experiment alone',
  seconds: 80,
  limits: ['The vault is our own stand-in for a lender. Blend comes with the real apps.'],
  async run(b) {
    const hand = address((await b.hand()).publicKey())
    const vaults = {
      control: await b.create('lab-vault', 'control vault', hand, address(b.usd)),
      halley: await b.create('lab-vault', 'vault that will close', hand, address(b.usd)),
    }
    const [control, halley] = await Promise.all([
      b.account('the control account', { usd: TEN }),
      b.account("Halley's account", { usd: TEN }),
    ])
    const supply = async (arm: 'control' | 'halley', who: typeof control) => {
      const done = await b.chain.send(who, call(vaults[arm], 'supply', address(who.publicKey()), i128(TEN)))
      b.say(arm, 'act', 'Put 10 into the vault', done.hash)
      b.check(arm, 'the vault owes', units(TEN), units(BigInt(done.value as bigint)), 'settled', done.hash)
    }
    const redeem = (who: typeof control, vault: string) => call(vault, 'redeem', address(who.publicKey()), i128(TEN))
    const position = async () => ({
      holds: units((await b.holds(halley.publicKey())).usd),
      owed: units((await b.chain.read(vaults.halley, 'claim', address(halley.publicKey()))) as bigint),
    })

    await supply('control', control)
    const back = await b.chain.send(control, redeem(control, vaults.control))
    b.say('control', 'act', 'Took 10 out again', back.hash)
    b.check('control', 'came home', units(TEN), units((await b.holds(control.publicKey())).usd), 'settled', back.hash)
    b.outcome.control = 'Put in 10, took out 10'

    await supply('halley', halley)
    const step = follow(b, 'halley')
    const signed = await b.signed(halley, redeem(halley, vaults.halley))
    await b.break(vaults.halley, 'set_open', [boolean(false)], 'The vault closes withdrawals')
    await b.undone('halley', signed, position, 'Taking the 10 out', 102)
    const during = await position()
    step.to('AWAITING_EXTERNAL', `Home: ${during.holds}. Still owed by the vault: ${during.owed}. Not home, and not lost`)
    b.check('halley', 'home and still owed while it is closed', plain({ holds: units(0n), owed: units(TEN) }), plain(during), 'read')
    b.check('halley', 'the step is not called finished', 'AWAITING_EXTERNAL', step.state, 'our program')

    await b.restore(vaults.halley, 'set_open', [boolean(true)], 'The vault opens again')
    step.to('RECOVERING', 'Trying again')
    const done = await b.chain.send(halley, redeem(halley, vaults.halley))
    step.to('RECONCILED', 'The money is home')
    b.check(
      'halley',
      'home and still owed at the end',
      plain({ holds: units(TEN), owed: units(0n) }),
      plain(await position()),
      'settled',
      done.hash,
    )
    b.outcome.halley = 'Showed 10 as still owed while the vault was closed. All 10 came home when it opened'
  },
}

export const slowBridge: Scenario = {
  id: 'slow-bridge',
  title: 'The money left one side and has not arrived on the other',
  fault: 'The bridge stops approving messages after the money was burned',
  expect: 'The careless sender sends again and moves twice as much as intended. Halley waits, and exactly one delivery is made',
  touches: 'Three new test bridges, made for this experiment alone',
  seconds: 140,
  limits: ["The bridge is our own stand-in, with both ends on one network. It shows the bookkeeping, not Circle's bridge."],
  async run(b) {
    const hand = await b.hand()
    const bridge = async (name: string) => {
      const id = await b.create('lab-bridge', name, address(hand.publicKey()), address(b.usd))
      await b.chain.send(hand, call(b.usd, 'transfer', address(hand.publicKey()), address(id), i128(1_000n * UNIT)))
      return id
    }
    const bridges = {
      control: await bridge('control bridge'),
      careless: await bridge('slow bridge for the careless sender'),
      halley: await bridge('slow bridge for Halley'),
    }
    const [control, careless, halley, far] = await Promise.all([
      b.account('the control account', { usd: TEN }),
      b.account('the careless account', { usd: 2n * TEN }),
      b.account("Halley's account", { usd: 2n * TEN }),
      b.account('the account on the other side'),
    ])
    const there = async () => (await b.holds(far.publicKey())).usd
    const send = async (arm: Arm, who: typeof control, text: string) => {
      const done = await b.chain.send(who, call(bridges[arm], 'send', address(who.publicKey()), address(far.publicKey()), i128(TEN)))
      b.say(arm, 'act', text, done.hash)
      return done.value as bigint
    }
    const approve = (arm: Arm, id: bigint, text: string, what: 'setup' | 'restore' = 'restore') =>
      b.break(bridges[arm], 'approve', [u64(id)], text, what)
    const deliver = (arm: Arm, who: typeof control, id: bigint) => b.chain.send(who, call(bridges[arm], 'deliver', u64(id)))

    let before = await there()
    const first = await send('control', control, 'Sent 10. They are burned on this side')
    await approve('control', first, 'The control message is approved straight away', 'setup')
    const arrived = await deliver('control', control, first)
    b.check('control', 'arrived on the other side', units(TEN), units((await there()) - before), 'settled', arrived.hash)
    b.outcome.control = 'Sent 10, 10 arrived'

    b.say('lab', 'fault', 'The bridge stops approving messages')
    const lost = [await send('careless', careless, 'Sent 10')]
    b.say('careless', 'see', 'Nothing arrived, so it assumes the money is gone')
    lost.push(await send('careless', careless, 'Sent another 10'))

    const burned = await send('halley', halley, 'Sent 10')
    const step = follow(b, 'halley')
    const code = await b.codeFor(halley, call(bridges.halley, 'deliver', u64(burned)), 203)
    b.check('halley', 'the bridge says why nothing arrives: code', 203, code, 'simulated')
    step.to('AWAITING_EXTERNAL', 'The money is burned here and not there yet. Waiting for this same message, and sending nothing new')
    b.check(
      'halley',
      'spent once, nothing sent again',
      plain([units(TEN), '1']),
      plain([units((await b.holds(halley.publicKey())).usd), String(await b.chain.read(bridges.halley, 'sent'))]),
      'read',
    )

    before = await there()
    for (const id of lost) {
      await approve('careless', id, `The bridge works again and approves the careless sender's message ${id}`)
      await deliver('careless', careless, id)
    }
    const twice = (await there()) - before
    b.say('careless', 'see', `Both arrive. It wanted to send 10 and sent ${units(twice)}`)
    b.check('careless', 'arrived on the other side', units(2n * TEN), units(twice), 'read')
    b.outcome.careless = 'Wanted to send 10, sent 20'

    before = await there()
    await approve('halley', burned, "The bridge approves Halley's message")
    step.to('RECOVERING', 'The same message can be delivered now')
    const done = await deliver('halley', halley, burned)
    step.to('RECONCILED', 'It arrived')
    b.check('halley', 'arrived on the other side', units(TEN), units((await there()) - before), 'settled', done.hash)
    b.check(
      'halley',
      'delivering it a second time: refused with code',
      204,
      await b.codeFor(halley, call(bridges.halley, 'deliver', u64(burned)), 204),
      'simulated',
    )
    b.outcome.halley = 'Sent 10 once, waited, and exactly 10 arrived'
  },
}

/** A small web shop on this computer. It gives a report only for an order that was paid for. */
export async function reportShop(paid: (order: string) => Promise<boolean>) {
  const lose = new Set<string>()
  const service = createServer(async (request, reply) => {
    const order = request.url?.slice(1) ?? ''
    const sold = await paid(order)
    if (lose.delete(order)) return void request.socket.destroy()
    reply.writeHead(sold ? 200 : 402).end(sold ? `Report for order ${order}` : 'Not paid')
  })
  await new Promise<void>(ready => service.listen(0, '127.0.0.1', ready))
  const { port } = service.address() as AddressInfo
  return {
    loseNextAnswer: (order: string) => void lose.add(order),
    /** Asks once. Not with `fetch`: Halley's server makes that ask again after a lost answer, and then nothing would be lost here. */
    collect: (order: string) =>
      new Promise<string>((arrived, failed) => {
        get({ host: '127.0.0.1', port, path: `/${order}`, agent: false }, answer => {
          if (answer.statusCode === 200) return void text(answer).then(arrived, failed)
          answer.resume()
          failed(new Error(`the shop answered ${answer.statusCode}`))
        }).on('error', () => failed(new Error('no answer')))
      }),
    async close() {
      service.closeAllConnections()
      await new Promise(done => service.close(done))
    },
  }
}

export const lostAnswer: Scenario = {
  id: 'lost-answer',
  title: 'You paid, and the shop never answered',
  fault: 'The shop takes the payment, then its answer is lost',
  expect: 'The careless buyer orders again and pays twice. Halley asks for the same order and pays once',
  touches: 'A new test shop, and a small web service that runs only during this experiment',
  seconds: 70,
  limits: ['The shop is our own stand-in. The real payment services, x402 and MPP, are in trip R06.'],
  async run(b) {
    const seller = await b.account('the shop')
    const shop = await b.create('lab-shop', 'shop', address(seller.publicKey()), address(b.usd), i128(UNIT))
    const [control, careless, halley] = await Promise.all([
      b.account('the control account', { usd: 5n * UNIT }),
      b.account('the careless account', { usd: 5n * UNIT }),
      b.account("Halley's account", { usd: 5n * UNIT }),
    ])

    // Whether an order was paid for is read from Stellar, not taken from the buyer.
    const { collect, loseNextAnswer, close } = await reportShop(
      async order => /^[0-9a-f]{64}$/.test(order) && !!(await b.chain.read(shop, 'sale', bytes(order)).catch(() => null)),
    )
    const said = (id: string) => collect(id).catch((e: Error) => e.message)
    const order = () => randomBytes(32).toString('hex')
    const pay = async (arm: Arm, who: typeof control, id: string, text: string) => {
      const done = await b.chain.send(who, call(shop, 'pay', address(who.publicKey()), bytes(id)))
      b.say(arm, 'act', text, done.hash)
      return done
    }
    const spent = async (who: typeof control) => units(5n * UNIT - (await b.holds(who.publicKey())).usd)
    const wanted = (id: string) => sha256(`Report for order ${id}`)

    try {
      const calm = order()
      b.check('control', 'asking before paying', 'the shop answered 402', await said(calm), 'our program')
      await pay('control', control, calm, 'Paid 1 for a report')
      b.check('control', 'the report arrived', wanted(calm), sha256(await collect(calm)), 'our program')
      b.check('control', 'spent', units(UNIT), await spent(control), 'read')
      b.outcome.control = 'Paid 1, got the report'

      b.say('lab', 'fault', 'The shop will lose its next answer to each of the other two')
      const first = order()
      loseNextAnswer(first)
      await pay('careless', careless, first, 'Paid 1 for a report')
      b.check('careless', 'the answer was lost', 'no answer', await said(first), 'our program')
      const second = order()
      await pay('careless', careless, second, 'Heard nothing, so placed a new order and paid again')
      await collect(second)
      b.check('careless', 'spent', units(2n * UNIT), await spent(careless), 'read')
      b.outcome.careless = 'Paid 2 for one report'

      const only = order()
      loseNextAnswer(only)
      await pay('halley', halley, only, 'Paid 1 for a report')
      b.check('halley', 'the answer was lost', 'no answer', await said(only), 'our program')
      await pay('halley', halley, only, 'Paid for the same order again. The shop gives back the first receipt and takes nothing')
      b.check('halley', 'the report for that same order arrived', wanted(only), sha256(await collect(only)), 'our program')
      b.check('halley', 'spent', units(UNIT), await spent(halley), 'read')
      b.outcome.halley = 'Paid 1, asked again with the same order, got the report'
    } finally {
      await close()
    }
  },
}

const boolean = (value: boolean) => xdr.ScVal.scvBool(value)
