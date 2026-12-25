import { Operation } from '@stellar/stellar-sdk'
import { BaseError, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { Refused, address, bytes, call, i128, u32 } from '@orbit/stellar'
import {
  ARC,
  CIRCLE,
  PLEASE_DELIVER,
  approval,
  approveOnArc,
  arc,
  arcBalance,
  arcSide,
  arcTx,
  arcWasSilent,
  canCross,
  circle,
  deliver,
  finishCrossings,
  leaveArc,
  sendOnArc,
  transmitterAbi,
  wasDelivered,
} from './crossing.ts'
import { AppFault } from './fault.ts'
import type { Journey } from './journey.ts'
import { ONE, USDC, amount, asset, buyExactly, readiness, units } from './money.ts'
import { plainError } from './trip.ts'

const six = (atoms: bigint) => units(atoms * 10n)
/** Left on Arc so that it can pay the fees there. */
const FOR_FEES = 50_000n

/** R05. The dollar leaves Stellar for another network, and comes home. */
export const bridge: Journey = {
  id: 'R05',
  name: 'Cross to another network and back',
  apps: ["Circle's bridge (CCTP)", 'Arc'],
  about:
    'A Circle test dollar is destroyed on Stellar and made again on Arc, another network. Then it does the same thing in the other direction. Circle approves each arrival.',
  steps: [
    { name: 'ready', app: "Circle's bridge", what: "Check Circle's contracts, and finish anything an earlier trip left half way" },
    { name: 'dollar', app: "Stellar's own exchange", what: 'Bring one test dollar: buy it, or take it over from the trip before' },
    { name: 'allow', app: 'Circle USDC', what: 'Allow the bridge to take exactly this dollar' },
    { name: 'leave', app: "Circle's bridge", what: 'The dollar leaves Stellar' },
    { name: 'arrive', app: 'Arc', what: 'It arrives on Arc, less the delivery fee' },
    { name: 'allow-back', app: 'Arc', what: 'Allow the bridge on Arc to take it' },
    { name: 'return', app: 'Arc', what: 'The dollar leaves Arc' },
    { name: 'tamper', app: "Circle's bridge", what: 'Change the approved message to name someone else, and be turned down' },
    { name: 'home', app: "Circle's bridge", what: 'It arrives back on Stellar' },
    { name: 'twice', app: "Circle's bridge", what: 'Deliver both crossings a second time, and be turned down' },
  ],
  giveBack: { name: 'give-back', app: 'Circle USDC', what: 'Give the dollar back to the account it came from' },
  async run(trip, { traveller, arcKey }) {
    const { chain, store, id } = trip
    const me = traveller.publicKey()
    const there = privateKeyToAccount(arcKey).address
    const seqOf = (name: string) => bridge.steps.findIndex(s => s.name === name)

    await trip.step('ready', async step => {
      const [found, code] = await Promise.all([
        finishCrossings(store, chain, traveller),
        Promise.all((['messenger', 'transmitter', 'forwarder'] as const).map(c => chain.code(CIRCLE[c]))),
      ])
      await step.see({ finishedFromBefore: found, stellarAccount: me, arcAccount: there })
      step.check("Circle's contracts run the code we looked at", Object.values(CIRCLE.code).join(), code.join(), 'read')
      step.check('the other network is Arc', 5_042_002, await arc.getChainId(), 'read')
      if (!(await readiness(me, USDC)).canHold) await chain.sendClassic([traveller], [Operation.changeTrust({ asset: asset(USDC) })])
    })
    // One tiny unit more than the other side can count, to show where it goes.
    const owner = trip.dollar?.account
    const given = trip.dollar?.atoms ?? 0n
    const { crosses, stays } = canCross(owner ? given : ONE + 5n)
    await trip.step('dollar', async step => {
      if (!owner) return void (await buyExactly(step, traveller, USDC, crosses + stays))
      const { changed } = await step.send({
        from: owner,
        classic: [Operation.payment({ destination: me, asset: asset(USDC), amount: amount(given) })],
        watch: [
          [owner.publicKey(), USDC],
          [me, USDC],
        ],
        protectedBy: "Stellar's own payment rules",
      })
      step.check('handed over and received', `-${units(given)},${units(given)}`, changed.map(units).join(), 'settled')
    })
    trip.arrived((owner ?? traveller).publicKey(), crosses + stays)
    await trip.step('allow', async step => {
      const until = (await chain.ledger()) + 200
      await step.send({
        from: traveller,
        call: call(USDC.contract, 'approve', address(me), address(CIRCLE.messenger), i128(crosses), u32(until)),
        watch: [[me, USDC]],
        protectedBy: 'The coin itself: the bridge can take this much, for about 17 minutes, and no more',
      })
    })

    const maxFee = await trip.step('leave', async step => {
      const fees = await circle<{ finalityThreshold: number; forwardFee: { high: number } }[]>(
        `/v2/burn/USDC/fees/27/${ARC.domain}?forward=true`,
      )
      const fee = fees?.find(f => f.finalityThreshold === 2000)?.forwardFee.high
      if (!fee) throw new AppFault('Circle did not say what delivery costs')
      const most = BigInt(fee) * 10n
      if (most * 2n > crosses) throw new AppFault(`delivery costs up to ${units(most)} USDC today, which is too much for one dollar`)
      await step.see({
        deliveryCostsAtMost: `${units(most)} USDC`,
        crosses: `${units(crosses)} USDC`,
        staysBecauseTooSmall: `${units(stays)} USDC`,
      })
      const { changed } = await step.send({
        from: traveller,
        call: call(
          CIRCLE.messenger,
          'deposit_for_burn_with_hook',
          address(me),
          i128(crosses),
          u32(ARC.domain),
          bytes(arcSide(there)),
          address(USDC.contract),
          bytes('00'.repeat(32)),
          i128(most),
          u32(2000),
          bytes(PLEASE_DELIVER),
        ),
        watch: [[me, USDC]],
        protectedBy: 'Circle. Once the dollar has left, only Circle can approve its arrival',
        // Saved before it is sent, so that a crash can never lose sight of it.
        saved: hash =>
          store.saveCrossing({
            runId: id,
            seq: seqOf('leave'),
            direction: 'to-arc',
            sourceTx: hash,
            amount: crosses.toString(),
            recipient: there,
          }),
      })
      step.check('exactly this left Stellar', units(crosses), units(-changed[0]!), 'settled')
      return most / 10n
    })
    const out = (await store.crossings('unfinished')).at(-1)!

    const landed = await trip.step('arrive', async step => {
      const before = await arcBalance(there)
      await step.see({ waitingFor: 'Circle to approve and deliver', left: out.source_tx, onArcBefore: `${six(before)} USDC` })
      const { forwardTxHash } = await approval(store, out)
      const tx = await step.elsewhere({
        protectedBy: 'Circle, which signs every arrival',
        sentBy: "Circle's delivery service",
        run: () => arcTx(forwardTxHash as Hex, there),
      })
      const got = BigInt(tx.moves[0]?.atoms ?? '0')
      await store.finishCrossing(out.source_tx, forwardTxHash!)
      step.check('it cost no more than we agreed to', true, got > 0n && got + maxFee >= crosses / 10n, 'settled')
      step.note({ arrived: `${six(got)} USDC`, deliveryCost: `${six(crosses / 10n - got)} USDC` })
      return got
    })

    const back = landed - FOR_FEES
    await trip.step('allow-back', step =>
      step.elsewhere({
        protectedBy: 'The coin itself: this much and no more',
        sentBy: 'us',
        run: saved => sendOnArc(arcKey, ARC.usdc, approveOnArc(back), saved),
      }),
    )
    await trip.step('return', async step => {
      await step.see({ sending: `${six(back)} USDC`, keptForFeesOnArc: `${six(FOR_FEES)} USDC` })
      const tx = await step.elsewhere({
        protectedBy: 'Circle, and the message itself: only our Stellar account can be paid',
        sentBy: 'us',
        run: saved =>
          sendOnArc(arcKey, ARC.messenger, leaveArc(back, me), async hash => {
            await store.saveCrossing({
              runId: id,
              seq: seqOf('return'),
              direction: 'to-stellar',
              sourceTx: hash,
              amount: (back * 10n).toString(),
              recipient: me,
            })
            await saved(hash)
          }),
      })
      step.check('exactly this left Arc', six(back), six(-BigInt(tx.moves[0]?.atoms ?? '0')), 'settled')
    })
    const home = (await store.crossings('unfinished')).at(-1)!
    const approved = await approval(store, home)

    await trip.step('tamper', async step => {
      // The last characters of the message name who is paid. We put another account there.
      const other = Buffer.from(trip.manifest.reporters[0]!, 'utf8').toString('hex')
      const changed = approved.message.slice(0, -other.length) + other
      const refused = await refusal(() => chain.simulate(me, deliver(changed, approved.attestation)))
      await step.see({ circleSays: refused ?? 'nothing' })
      step.check('a changed message is turned down', true, refused !== null, 'simulated')
      step.check('and the real one is still waiting', false, await wasDelivered(chain, approved.message), 'read')
      await step.refused("Circle's signature covers every character of the message")
    })
    await trip.step('home', async step => {
      const { changed } = await step.send({
        from: traveller,
        call: deliver(approved.message, approved.attestation),
        watch: [[me, USDC]],
        protectedBy: 'Circle, which signs every arrival. Anyone may deliver it, but only to us',
      })
      await store.finishCrossing(home.source_tx, step.hash!)
      step.check('all of it arrived', units(back * 10n), units(changed[0]!), 'settled')
    })
    await trip.step('twice', async step => {
      await step.mustRefuse("on Stellar, Circle's code for already used", 6908, () =>
        chain.simulate(me, deliver(approved.message, approved.attestation)),
      )
      const first = (await store.crossings('all')).find(c => c.source_tx === out.source_tx)!
      const again = await refusal(() =>
        arc.simulateContract({
          account: there,
          address: ARC.transmitter,
          abi: transmitterAbi,
          functionName: 'receiveMessage',
          args: [first.message as Hex, first.attestation as Hex],
        }),
      )
      step.check('on Arc it is turned down too', true, /nonce already used/i.test(again ?? ''), 'simulated')
      await step.refused('Circle, which remembers every message it has delivered')
    })
    const cameHome = back * 10n + stays
    if (owner)
      await trip.step('give-back', async step => {
        const { changed } = await step.send({
          from: traveller,
          classic: [Operation.payment({ destination: owner.publicKey(), asset: asset(USDC), amount: amount(cameHome) })],
          watch: [
            [me, USDC],
            [owner.publicKey(), USDC],
          ],
          protectedBy: "Stellar's own payment rules",
        })
        step.check('given back and received', `-${units(cameHome)},${units(cameHome)}`, changed.map(units).join(), 'settled')
      })
    trip.handOn(cameHome)
    trip.limits.push(
      `Of ${units(crosses)} test dollar, ${units(back * 10n)} came home. ${six(crosses / 10n - landed)} paid for delivery, and ${six(FOR_FEES)} stayed on Arc to pay its fees.`,
      'This is not trustless. Circle approves every crossing, and Circle can also stop.',
      'Nothing here is a price or a profit. Both dollars are free test coins.',
      'XLM for fees on Stellar came from the test faucet.',
    )
  },
}

/** The app's words when it says no. Null if it said yes. Silence is not a no, so it is thrown. */
export async function refusal(ask: () => Promise<unknown>): Promise<string | null> {
  try {
    await ask()
    return null
  } catch (error) {
    const said = error instanceof Refused || (error instanceof BaseError && !arcWasSilent(error))
    if (!said) throw error
    return plainError(error)
  }
}
