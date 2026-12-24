import { Asset, AuthClawbackEnabledFlag, AuthRequiredFlag, AuthRevocableFlag, type Keypair, Operation } from '@stellar/stellar-sdk'
import { lookAtCoins } from '@orbit/mirror'
import { TESTNET } from '@orbit/stellar'
import type { Journey } from './journey.ts'
import { type Coin, ONE, amount, newAccount, units } from './money.ts'

/** R09. A coin only approved people may hold. The real ones are only looked at. */
export const restricted: Journey = {
  id: 'R09',
  name: 'Hold a restricted asset',
  apps: ['Ondo USDY', 'Etherfuse USTRY', 'Franklin Templeton BENJI', "Stellar's asset controls"],
  about:
    'We look at three real treasury funds, read-only. Then we issue our own test asset with the same controls and see who can hold it, who cannot, and who can get out.',
  steps: [
    {
      name: 'real',
      app: 'The real network, read-only',
      what: 'Look at real treasury funds: who may hold them, and whether you could sell today',
    },
    { name: 'issue', app: "Stellar's asset controls", what: 'Issue a test asset that needs approval to hold' },
    { name: 'approve', app: "Stellar's asset controls", what: 'Approve one holder, and give them 10' },
    { name: 'blocked', app: "Stellar's asset controls", what: 'Send some to someone not approved, and be turned down' },
    { name: 'second', app: "Stellar's asset controls", what: 'Approve the second holder' },
    { name: 'passes', app: "Stellar's asset controls", what: 'Send the same amount again, and it arrives' },
    { name: 'freeze', app: "Stellar's asset controls", what: 'Take the approval away again' },
    { name: 'frozen', app: "Stellar's asset controls", what: 'The frozen holder tries to send, and is turned down' },
    { name: 'exit', app: "Stellar's asset controls", what: 'The approved holder hands everything back to the issuer' },
  ],
  async run(trip, { real, coins }) {
    const { chain } = trip
    await trip.step('real', async step => {
      const { provider } = await real.provider()
      const seen = await lookAtCoins(
        real.look(provider),
        coins.filter(c => c.kind === 'treasury'),
      )
      await step.see(Object.fromEntries(seen.map(c => [c.code, c])))
      step.check('funds we could look up', seen.length, seen.filter(c => c.holders !== null).length, 'read')
    })

    const [issuer, first, second] = await Promise.all([newAccount(chain), newAccount(chain), newAccount(chain)])
    const code = 'ODTBILL'
    const paper = new Asset(code, issuer.publicKey())
    const coin: Coin = { code, issuer: issuer.publicKey(), contract: paper.contractId(TESTNET.passphrase) }
    const protectedBy = "Stellar's own asset controls, which no app can skip"
    const allow = (who: Keypair, authorized: boolean) =>
      Operation.setTrustLineFlags({ source: issuer.publicKey(), trustor: who.publicKey(), asset: paper, flags: { authorized } })
    const pay = (from: Keypair, to: string, atoms: bigint) => [
      Operation.payment({ source: from.publicKey(), destination: to, asset: paper, amount: amount(atoms) }),
    ]
    const [a, b] = [first.publicKey(), second.publicKey()]

    await trip.step('issue', async step => {
      await step.see({
        asset: `${code}:${issuer.publicKey()}`,
        meaning: 'A test asset we made. It is not a security, and it is backed by nothing',
      })
      await step.send({
        from: issuer,
        classic: [Operation.setOptions({ setFlags: (AuthRequiredFlag | AuthRevocableFlag | AuthClawbackEnabledFlag) as never })],
        watch: [],
        protectedBy,
      })
      // The token contract lets us measure balances the same way as everywhere else.
      await chain.send(issuer, Operation.createStellarAssetContract({ asset: paper }))
    })
    // Both ask to hold it. Asking gives them nothing: the issuer has to say yes.
    await Promise.all([first, second].map(who => chain.sendClassic([who], [Operation.changeTrust({ asset: paper })])))
    await trip.step('approve', async step => {
      const { changed } = await step.send({
        from: first,
        signers: [issuer],
        classic: [allow(first, true), ...pay(issuer, a, 10n * ONE)],
        watch: [[a, coin]],
        protectedBy,
      })
      step.check('received', '10', units(changed[0]!), 'settled')
    })
    await trip.step('blocked', step =>
      step.sendToFail(
        {
          from: first,
          classic: pay(first, b, 4n * ONE),
          watch: [
            [a, coin],
            [b, coin],
          ],
          protectedBy,
        },
        'paymentNotAuthorized',
      ),
    )
    await trip.step(
      'second',
      async step => void (await step.send({ from: issuer, classic: [allow(second, true)], watch: [], protectedBy })),
    )
    await trip.step('passes', async step => {
      const { changed } = await step.send({
        from: first,
        classic: pay(first, b, 4n * ONE),
        watch: [
          [a, coin],
          [b, coin],
        ],
        protectedBy,
      })
      step.check('sent and received', '-4,4', changed.map(units).join(), 'settled')
    })
    await trip.step(
      'freeze',
      async step => void (await step.send({ from: issuer, classic: [allow(second, false)], watch: [[b, coin]], protectedBy })),
    )
    await trip.step('frozen', step =>
      step.sendToFail(
        {
          from: second,
          classic: pay(second, a, ONE),
          watch: [
            [a, coin],
            [b, coin],
          ],
          protectedBy,
        },
        'paymentSrcNotAuthorized',
      ),
    )
    await trip.step('exit', async step => {
      const { changed } = await step.send({
        from: first,
        classic: pay(first, issuer.publicKey(), 6n * ONE),
        watch: [[a, coin]],
        protectedBy,
      })
      step.check('handed back', '-6', units(changed[0]!), 'settled')
      const [left, stuck] = await Promise.all([chain.balance(coin.contract, a), chain.balance(coin.contract, b)])
      step.check('the approved holder is out completely', '0', units(left), 'read')
      step.check('the frozen holder is still stuck with', '4', units(stuck), 'read')
    })
    trip.limits.push(
      'We never bought, sold or held the real funds. We only read what anyone can read.',
      "Selling on an exchange is not the same as the fund paying you back. We cannot test the fund's own redemption.",
      'We did not check what each fund is worth today against its price on the exchange. We have no independent source for that yet.',
    )
  },
}
