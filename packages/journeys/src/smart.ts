import { Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk'
import { MemoryStorage } from 'smart-account-kit'
import { TESTNET, address, i128, isNoAnswer, struct, u32 } from '@orbit/stellar'
import type { Journey } from './journey.ts'
import { ONE, USDC, XLM, buyExactly, newAccount, units } from './money.ts'
import { Passkey } from './passkey.ts'
import { plainError } from './trip.ts'
import { ACCOUNTS, SITE, addRule, agentKey, allowance, approved, kitFor, pay, phone, removeRule } from './wallet.ts'

const [EACH, TOTAL] = [ONE / 10n, ONE / 5n]
/** About an hour. */
const LASTS = 720

/** R08. An account opened with a passkey, an agent with an allowance, and a lost phone. */
export const smart: Journey = {
  id: 'R08',
  name: 'Let an agent spend, and lose your phone',
  apps: ['OpenZeppelin smart accounts', 'smart-account-kit', 'Our spending rule'],
  about:
    'A dollar goes into an account that opens with a passkey and never holds XLM for fees. An agent may spend from it, at one shop, up to a limit, for an hour. Then the phone is lost, and a recovery key moves the account to a new one.',
  steps: [
    { name: 'open', app: 'OpenZeppelin smart accounts', what: 'Open an account with a passkey. Someone else pays the fee' },
    { name: 'other-site', app: 'smart-account-kit', what: 'Another website tries to use the same passkey' },
    { name: 'dollar', app: "Stellar's own exchange", what: 'A friend buys exactly one test dollar' },
    { name: 'fill', app: 'Circle USDC', what: 'The friend sends it to the account' },
    { name: 'spend', app: 'OpenZeppelin smart accounts', what: 'The passkey approves a payment of 0.1' },
    { name: 'backup', app: 'OpenZeppelin smart accounts', what: 'Add a recovery key that can change the account, but cannot spend' },
    { name: 'hire', app: 'Our spending rule', what: 'Let an agent spend 0.1 at a time, 0.2 in all, at one shop, for an hour' },
    { name: 'agent-1', app: 'Our spending rule', what: 'The agent pays the shop 0.1' },
    { name: 'agent-no', app: 'Our spending rule', what: 'The agent tries everything it should not do' },
    { name: 'agent-2', app: 'Our spending rule', what: 'The agent pays the shop another 0.1, which uses up its budget' },
    { name: 'budget', app: 'Our spending rule', what: 'The agent tries to pay once more' },
    { name: 'fire', app: 'OpenZeppelin smart accounts', what: 'The passkey takes the permission away' },
    { name: 'fired', app: 'OpenZeppelin smart accounts', what: 'The agent tries again' },
    { name: 'new-phone', app: 'OpenZeppelin smart accounts', what: 'The phone is lost. The recovery key lets a new one in' },
    { name: 'old-phone', app: 'OpenZeppelin smart accounts', what: 'The new phone locks the old one out' },
    { name: 'locked-out', app: 'OpenZeppelin smart accounts', what: 'The old phone and the recovery key try to spend' },
    { name: 'still-ours', app: 'OpenZeppelin smart accounts', what: 'The new phone spends what is left' },
  ],
  async run(trip, { sponsor }) {
    const { chain, manifest } = trip
    if (!manifest.connected) throw new Error('our spending rule has not been deployed')
    const limitAt = manifest.connected.agentLimit
    const payer = sponsor.publicKey()
    const rpc = chain.server.serverURL.toString()
    const passkey = new Passkey(SITE)
    const storage = new MemoryStorage()
    const kit = kitFor(passkey, sponsor, rpc, storage)
    const [mine, agent, spare] = [phone(passkey), agentKey(Keypair.random()), agentKey(Keypair.random())]
    const byAccount = 'The account itself, which checks every approval on Stellar'
    const byRule = 'Our spending rule, which the account asks before every payment by the agent'

    const me = await trip.step('open', async step => {
      const made = await kit.createWallet('Halley', 'traveller')
      const tx = TransactionBuilder.fromXDR(made.signedTransaction!, TESTNET.passphrase)
      const op = tx.operations[0]
      if (op?.type !== 'invokeHostFunction') throw new Error('the library built something we did not expect')
      await step.see({ account: made.contractId, passkeyFor: SITE, paidBy: payer })
      const { hash, ledger } = await step.send({
        from: sponsor,
        call: Operation.invokeHostFunction({ func: op.func, auth: [] }),
        watch: [],
        protectedBy: byAccount,
      })
      // We sent it, not the library. So we tell it where to look, and it checks Stellar's history for itself.
      await storage.update(made.credentialId, { deploymentStatus: 'deployed', creationTransactionHash: hash, creationLedger: ledger })
      step.check("the account runs OpenZeppelin's code", ACCOUNTS.code, await chain.code(made.contractId), 'read')
      const found = await kit.connectWallet({ credentialId: made.credentialId, fresh: true })
      step.check(
        'the library checked where the account came from, and that this passkey opens it',
        made.contractId,
        found?.contractId,
        'read',
      )
      return made.contractId
    })
    await trip.step('other-site', async step => {
      const said = await kitFor(passkey, sponsor, rpc, storage, 'https://halley-rewards.example')
        .connectWallet({ credentialId: passkey.id, fresh: true })
        .then(
          () => 'let in',
          error => (isNoAnswer(error) ? Promise.reject(error) : plainError(error)),
        )
      await step.see({ otherSite: 'halley-rewards.example', said })
      step.check('the passkey will not sign for it', true, said.includes('belongs to halley.example'), 'simulated')
      await step.refused('The passkey. On a real device, the browser and the phone do this')
    })

    const friend = await newAccount(chain, USDC)
    const [shop, stranger] = await Promise.all([newAccount(chain, USDC), newAccount(chain, USDC)])
    const [shopId, strangerId] = [shop.publicKey(), stranger.publicKey()]
    await trip.step('dollar', step => buyExactly(step, friend, USDC, ONE))
    await trip.step('fill', async step => {
      const { changed } = await step.send({
        from: friend,
        call: pay(USDC.contract, friend.publicKey(), me, ONE),
        watch: [[me, USDC]],
        protectedBy: 'Stellar',
      })
      step.check('the account received', '1', units(changed[0]!), 'settled')
    })
    await trip.step('spend', async step => {
      const { changed } = await step.send({
        from: sponsor,
        call: await approved(chain, payer, pay(USDC.contract, me, strangerId, EACH), 0, mine),
        watch: [
          [me, USDC],
          [strangerId, USDC],
        ],
        protectedBy: byAccount,
      })
      step.check('sent and received', `-${units(EACH)},${units(EACH)}`, changed.map(units).join(), 'settled')
      step.check('XLM the account has ever held', '0', units(await chain.balance(XLM.contract, me)), 'read')
    })
    await trip.step('backup', async step => {
      const { value } = await step.send({
        from: sponsor,
        call: await approved(chain, payer, addRule(me, { name: 'recovery', who: spare, only: me }), 0, mine),
        watch: [[me, USDC]],
        protectedBy: byAccount,
      })
      step.check('it became rule', 1, (value as { id: number }).id, 'settled')
    })

    const rule = await trip.step('hire', async step => {
      const until = (await chain.ledger()) + LASTS
      const settings = struct({ shop: address(shopId), per_payment: i128(EACH), total: i128(TOTAL) })
      await step.see({ shop: shopId, each: units(EACH), inAll: units(TOTAL), endsAtLedger: until })
      const { value } = await step.send({
        from: sponsor,
        call: await approved(
          chain,
          payer,
          addRule(me, { name: 'agent', who: agent, only: USDC.contract, until, policy: { at: limitAt, settings } }),
          0,
          mine,
        ),
        watch: [[me, USDC]],
        protectedBy: byRule,
      })
      const { id, valid_until } = value as { id: number; valid_until: number }
      step.check('it ends by itself at ledger', until, valid_until, 'settled')
      return id
    })
    const byAgent = (to: string, atoms: bigint, coin = USDC.contract) => approved(chain, payer, pay(coin, me, to, atoms), rule, agent)
    const tryIt = async (op: ReturnType<typeof approved>) => chain.simulate(payer, await op)
    const agentPays = (name: string, spent: bigint) =>
      trip.step(name, async step => {
        const { changed } = await step.send({
          from: sponsor,
          call: await byAgent(shopId, EACH),
          watch: [
            [me, USDC],
            [shopId, USDC],
          ],
          protectedBy: byRule,
        })
        step.check('sent and received', `-${units(EACH)},${units(EACH)}`, changed.map(units).join(), 'settled')
        step.check(
          'its budget shows',
          units(spent),
          units(((await chain.read(limitAt, 'allowance', address(me), u32(rule))) as { spent: bigint }).spent),
          'read',
        )
      })
    await agentPays('agent-1', EACH)
    await trip.step('agent-no', async step => {
      await step.mustRefuse('pay someone else', 405, () => tryIt(byAgent(strangerId, EACH)))
      await step.mustRefuse('pay more than its limit at once', 406, () => tryIt(byAgent(shopId, EACH + 1n)))
      await step.mustRefuse('let someone else take the money later', 404, async () =>
        tryIt(approved(chain, payer, allowance(me, USDC.contract, strangerId, EACH, (await chain.ledger()) + 100), rule, agent)),
      )
      await step.mustRefuse('change the account itself', 3002, () => tryIt(approved(chain, payer, removeRule(me, 0), rule, agent)))
      await step.refused(byRule)
    })
    await agentPays('agent-2', TOTAL)
    await trip.step('budget', async step => {
      await step.mustRefuse('pay when the budget is used up', 407, () => tryIt(byAgent(shopId, EACH)))
      await step.refused(byRule)
    })
    await trip.step(
      'fire',
      async step =>
        void (await step.send({
          from: sponsor,
          call: await approved(chain, payer, removeRule(me, rule), 0, mine),
          watch: [[me, USDC]],
          protectedBy: byAccount,
        })),
    )
    await trip.step('fired', async step => {
      await step.mustRefuse('pay after its permission is gone', 3000, () => tryIt(byAgent(shopId, EACH)))
      await step.refused(byAccount)
    })

    const next = phone(new Passkey(SITE))
    const newRule = await trip.step('new-phone', async step => {
      const { value } = await step.send({
        from: sponsor,
        call: await approved(chain, payer, addRule(me, { name: 'new phone', who: next }), 1, spare),
        watch: [[me, USDC]],
        protectedBy: byAccount,
      })
      return (value as { id: number }).id
    })
    await trip.step(
      'old-phone',
      async step =>
        void (await step.send({
          from: sponsor,
          call: await approved(chain, payer, removeRule(me, 0), newRule, next),
          watch: [[me, USDC]],
          protectedBy: byAccount,
        })),
    )
    await trip.step('locked-out', async step => {
      await step.mustRefuse('the old phone', 3000, () => tryIt(approved(chain, payer, pay(USDC.contract, me, strangerId, EACH), 0, mine)))
      await step.mustRefuse('the recovery key', 3002, () =>
        tryIt(approved(chain, payer, pay(USDC.contract, me, strangerId, EACH), 1, spare)),
      )
      await step.refused(byAccount)
    })
    await trip.step('still-ours', async step => {
      const left = ONE - EACH - TOTAL
      const { changed } = await step.send({
        from: sponsor,
        call: await approved(chain, payer, pay(USDC.contract, me, friend.publicKey(), left), newRule, next),
        watch: [
          [me, USDC],
          [friend.publicKey(), USDC],
        ],
        protectedBy: byAccount,
      })
      step.check('everything left', `-${units(left)},${units(left)}`, changed.map(units).join(), 'settled')
      step.check('nothing remains in the account', '0', units(await chain.balance(USDC.contract, me)), 'read')
    })
    trip.limits.push(
      'The passkeys here are made in software. They sign exactly as a real one does, but no phone or fingerprint was involved.',
      'Stellar does not check which website a passkey belongs to. The phone and the browser do.',
      'Neither the smart account library nor our spending rule has been audited. The accounts themselves were audited by OpenZeppelin at an earlier version.',
      'Whoever holds the recovery key can let themselves in, and could then spend. A real one needs a delay or a second person.',
      'We pay the network fees from test XLM.',
    )
  },
}
