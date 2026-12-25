import { randomBytes, randomInt } from 'node:crypto'
import { Address, Asset, Operation, xdr } from '@stellar/stellar-sdk'
import type { Call, Reader as AnyReader } from '@orbit/private'
import { type Chain, TESTNET, address, bytes, call, u32 } from '@orbit/stellar'
import type { Journey } from './journey.ts'
import { type Coin, ONE, amount, newAccount, units } from './money.ts'
import { reasonFor } from './trip.ts'

/** OpenZeppelin's private token contracts, version 0.8.0, put on the test network by the library's author. We read these fingerprints on 23 Dec 2026. */
export const PRIVATE = {
  checker: {
    at: 'CAN45PFA5CVUCU3JB77IE2JNWNTRCDWMRNG55U452L3N2IOCAGOLTUVQ',
    code: 'f6ca9bcf48d84f421bb487f0b521e3b091c608a1077662423ec951eff239f628',
  },
  maker: {
    at: 'CAWPCXMW47UET5Z4N5T44PRDGAY6CZVP2O2JDEBL7YWEUHJGQ2BR4L6R',
    code: '79d8004189cffa200c82f6702c5fb488cf33d2ce89665ab107c449c509e5bcca',
  },
  token: '0975f6507ee9d96c2bfaed95d2660ffe9f040820de8812d4d87f4c3e80982437',
  auditors: 'b8b247677b7d8148a4f82fabebf787eb0a43f995373adb6cc6e9d3564952c137',
}
const AUDITOR = 0
/** The contract's own words for "this proof is not true". */
const NOT_TRUE = 3506
const APP = "OpenZeppelin's private token"
/** It brings its own toolkit and the machinery for proofs, so it is loaded only when needed, or early by `loadLibraries`. */
export const privateLibrary = () => import('@orbit/private')
const PUT_IN = 10n * ONE

/** R07. A payment whose amount only the right people can read. */
export const privacy: Journey = {
  id: 'R07',
  name: 'Pay in private',
  apps: ["OpenZeppelin's private token (a preview)", 'stellar-confidential-token-sdk'],
  about:
    'One holder pays another. Everyone can see that it happened and that it was honest, but not how much. Then the receiver shows the amount to one chosen reader. The amount is never written in this report.',
  steps: [
    { name: 'checker', app: APP, what: 'Check that the contract that judges proofs is the one we expect' },
    { name: 'issue', app: "Stellar's asset controls", what: 'Issue a worthless test asset, and give the first holder 10' },
    { name: 'auditor', app: APP, what: 'Make an auditor list of our own, so that nobody else can read the amounts' },
    { name: 'named', app: APP, what: 'Name the auditor' },
    { name: 'token', app: APP, what: 'Make the private version of the test asset' },
    { name: 'open-first', app: APP, what: 'The first holder opens a private balance, and proves the key is theirs' },
    { name: 'open-second', app: APP, what: 'The second holder does the same' },
    { name: 'put-in', app: APP, what: 'Put 10 in. This part is public' },
    { name: 'ready', app: APP, what: 'Make it ready to spend' },
    { name: 'cheat', app: APP, what: 'Try three dishonest payments' },
    { name: 'pay', app: APP, what: 'Pay the second holder a secret amount' },
    { name: 'again', app: APP, what: 'Send the very same proof again, and be turned down' },
    { name: 'outside', app: 'Public records', what: 'Look at the payment as a stranger would' },
    { name: 'received', app: APP, what: 'The second holder reads what arrived' },
    { name: 'show', app: APP, what: 'The second holder shows the amount to one chosen reader' },
    { name: 'audit', app: APP, what: 'The auditor reads the amount too' },
    { name: 'gather', app: APP, what: 'The second holder makes it ready to spend' },
    { name: 'home', app: APP, what: 'The second holder takes 1 out again. This part is public' },
  ],
  async run(trip) {
    const { chain } = trip
    const { CHECKING_KEYS, PrivateToken, PrivateWallet, Reader, newAuditor, sha256 } = await privateLibrary()
    const protectedBy = 'The private token contract. It takes nothing without a proof that adds up'
    await trip.step('checker', async step => {
      const [checker, maker] = await Promise.all([chain.contract(PRIVATE.checker.at), chain.contract(PRIVATE.maker.at)])
      await step.see({ checker: PRIVATE.checker.at, maker: PRIVATE.maker.at, version: 'stellar-confidential 0.8.0' })
      step.check('the contract that judges proofs runs the code we looked at', PRIVATE.checker.code, checker?.code, 'read')
      step.check('the contract that makes tokens runs the code we looked at', PRIVATE.maker.code, maker?.code, 'read')
      // Without this, a proof could be honest and still be judged by the wrong rules.
      for (const { name, number, sha256: ours } of CHECKING_KEYS)
        step.check(
          `it judges "${name}" by the same rules as our library`,
          ours,
          sha256((await chain.read(PRIVATE.checker.at, 'get_verification_key', u32(number))) as Uint8Array),
          'read',
        )
    })

    const [issuer, first, second] = await Promise.all([newAccount(chain), newAccount(chain), newAccount(chain)])
    const [a, b] = [first.publicKey(), second.publicKey()]
    const paper = new Asset('ODPRIV', issuer.publicKey())
    const coin: Coin = { code: 'ODPRIV', issuer: issuer.publicKey(), contract: paper.contractId(TESTNET.passphrase) }
    await trip.step('issue', async step => {
      await step.see({ asset: `ODPRIV:${issuer.publicKey()}`, meaning: 'A test asset we made. It is backed by nothing' })
      await chain.send(issuer, Operation.createStellarAssetContract({ asset: paper }))
      await Promise.all([first, second].map(who => chain.sendClassic([who], [Operation.changeTrust({ asset: paper })])))
      const { changed } = await step.send({
        from: issuer,
        classic: [Operation.payment({ destination: a, asset: paper, amount: amount(PUT_IN) })],
        watch: [[a, coin]],
        protectedBy: "Stellar's own payment rules",
      })
      step.check('received', '10', units(changed[0]!), 'settled')
    })

    // The auditor can read everything, so it must be ours: whoever set up the shared test auditor could read our amounts.
    const auditor = newAuditor()
    const auditors = await trip.step('auditor', async step => {
      const make = Operation.createCustomContract({
        address: new Address(a),
        wasmHash: Buffer.from(PRIVATE.auditors, 'hex'),
        salt: randomBytes(32),
        constructorArgs: [address(a), address(a)],
      })
      return (await step.send({ from: first, call: make, watch: [], protectedBy: 'Only its maker can name an auditor' })).value as string
    })
    await trip.step('named', async step => {
      await step.see({ list: auditors, auditorKey: auditor.publicKey })
      await step.send({
        from: first,
        call: call(auditors, 'register_key', u32(AUDITOR), bytes(auditor.publicKey), address(a)),
        watch: [],
        protectedBy: 'Only its maker can name an auditor',
      })
      step.check(
        'the auditor on Stellar is ours',
        auditor.publicKey,
        Buffer.from((await chain.read(auditors, 'get_key', u32(AUDITOR))) as Uint8Array).toString('hex'),
        'read',
      )
    })
    const token = await trip.step('token', async step => {
      const { value, ledger } = await step.send({
        from: first,
        call: call(
          PRIVATE.maker.at,
          'deploy_vanilla_token',
          address(coin.contract),
          address(PRIVATE.checker.at),
          address(auditors),
          u32(randomInt(2 ** 32)),
        ),
        watch: [],
        protectedBy: "OpenZeppelin's token maker. Nobody has the power to freeze this token or take from it",
      })
      step.note({ token: value })
      step.check('it runs the private token code we looked at', PRIVATE.token, await chain.code(value as string), 'read')
      return new PrivateToken({
        id: value as string,
        rpc: chain.server.serverURL.toString(),
        passphrase: TESTNET.passphrase,
        since: ledger,
        seen: () => chain.seen,
      })
    })
    const [payer, payee] = [new PrivateWallet(token, a), new PrivateWallet(token, b)]
    const ask = ({ method, args }: Call) => call(token.id, method, ...args.map(x => xdr.ScVal.fromXDR(x, 'base64')))
    const secretAmount = 2n * ONE + 1n + BigInt(randomInt(5_999_999)) * 10n
    trip.keepSecret(
      secretAmount.toString(),
      units(secretAmount),
      ...[auditor.secret, ...payer.secrets(), ...payee.secrets()].flatMap(x => [x.toString(), x.toString(16)]),
    )
    const isRight = (found: bigint | null) => (found === secretAmount ? 'the right amount' : 'a wrong amount')

    await trip.step(
      'open-first',
      async step => void (await step.send({ from: first, call: ask(await payer.open(AUDITOR)), watch: [], protectedBy })),
    )
    await trip.step(
      'open-second',
      async step => void (await step.send({ from: second, call: ask(await payee.open(AUDITOR)), watch: [], protectedBy })),
    )
    const putIn = await trip.step('put-in', async step => {
      const { hash, changed } = await step.send({
        from: first,
        call: ask(await payer.putIn(PUT_IN)),
        watch: [
          [a, coin],
          [token.id, coin],
        ],
        protectedBy,
      })
      step.check('moved into the token contract', '-10,10', changed.map(units).join(), 'settled')
      return hash
    })
    await trip.step('ready', async step => {
      await step.send({ from: first, call: ask(await payer.collect()), watch: [[token.id, coin]], protectedBy })
      step.check('the first holder can spend', '10', units((await payer.balance()).ready), 'our program')
    })

    const honest = await trip.step('cheat', async step => {
      const [fake, real] = [
        await payer.pay(b, secretAmount, auditor.publicKey, 1000n * ONE),
        await payer.pay(b, secretAmount, auditor.publicKey),
      ]
      const tryIt = (c: Call) => chain.simulate(a, ask(c))
      await step.mustRefuse('claiming to have 1,000 more than is true, with a real proof of the lie', NOT_TRUE, () => tryIt(fake.call))
      await step.mustRefuse('changing the amount after the proof was made', NOT_TRUE, () => tryIt(real.changed))
      const [from, , data] = real.call.args
      await step.mustRefuse('sending a proof made for one person to another', NOT_TRUE, () =>
        tryIt({ ...real.call, args: [from!, from!, data!] }),
      )
      await step.refused(protectedBy)
      return real.call
    })
    const draft = await chain.simulate(a, ask(honest))
    const paid = await trip.step('pay', async step => {
      const { hash, changed } = await step.send({
        from: first,
        draft,
        watch: [
          [a, coin],
          [b, coin],
          [token.id, coin],
        ],
        protectedBy,
      })
      step.check('no coins moved in public', '0,0,0', changed.map(units).join(), 'settled')
      return hash
    })
    await trip.step('again', async step => {
      const { hash } = await step.sendToFail(
        {
          from: first,
          draft: await chain.repeat(a, draft),
          watch: [
            [a, coin],
            [b, coin],
            [token.id, coin],
          ],
          protectedBy,
        },
        'invokeHostFunctionTrapped',
      )
      step.check("the contract's own reason", NOT_TRUE, await chain.failureCode(hash), 'failed on-chain')
    })

    const seen = await token.transfer(paid)
    await trip.step('outside', async step => {
      await step.see({ anyoneCanSee: `${a} paid ${b} in ledger ${seen.ledger}`, nobodyCanSee: 'how much' })
      step.check('who paid whom is public', `${a} ${b}`, `${seen.from} ${seen.to}`, 'settled')
      // The same search has to find a public amount, or finding nothing would prove nothing.
      step.check('our search finds an amount that is public', true, await mentions(chain, putIn, PUT_IN), 'settled')
      step.check('the same search finds the secret amount', false, await mentions(chain, paid, secretAmount), 'settled')
      step.check("a stranger's key reads", 'a wrong amount', isRight(new PrivateWallet(token, a).guess(seen)), 'our program')
    })
    await trip.step('received', async step => {
      const { arrived } = await payee.balance()
      step.check('the second holder reads', 'the right amount', isRight(arrived), 'our program')
      step.check('the first holder has the rest', 'the right amount', isRight(PUT_IN - (await payer.balance()).ready), 'our program')
      step.note({ howWeKnow: 'Each holder worked it out with their own key, and it fits the sealed balance on Stellar' })
    })
    await trip.step('show', async step => {
      const reader = new Reader()
      const shown = await payee.show(paid, reader.request)
      await step.see({ readerAsked: reader.request.nu, about: paid })
      const outcome = (r: Awaited<ReturnType<AnyReader['read']>>) => ('refused' in r ? `refused at ${r.refused}` : isRight(r.amount))
      step.check('the chosen reader reads', 'the right amount', outcome(await reader.read(token, shown)), 'our program')
      step.check(
        'someone else, given the same file',
        'refused at verify-proof',
        outcome(await new Reader(reader.request).read(token, shown)),
        'our program',
      )
      step.check(
        'the same file, used to answer a new question',
        'refused at verify-proof',
        outcome(await reader.asksAgain().read(token, shown)),
        'our program',
      )
      const changed = { ...shown, vTildeDisc: `${shown.vTildeDisc.slice(0, -1)}${shown.vTildeDisc.endsWith('0') ? '1' : '0'}` }
      step.check(
        'a file with a different amount in it',
        'refused at verify-proof',
        outcome(await reader.read(token, changed)),
        'our program',
      )
    })
    await trip.step('audit', async step => {
      step.check('the auditor reads', 'the right amount', isRight(token.audit(auditor.secret, seen)), 'our program')
      step.check('someone with another key reads', 'a wrong amount', isRight(token.audit(newAuditor().secret, seen)), 'our program')
    })
    await trip.step(
      'gather',
      async step => void (await step.send({ from: second, call: ask(await payee.collect()), watch: [[token.id, coin]], protectedBy })),
    )
    await trip.step('home', async step => {
      const { changed } = await step.send({
        from: second,
        call: ask(await payee.takeOut(ONE, auditor.publicKey)),
        watch: [
          [b, coin],
          [token.id, coin],
        ],
        protectedBy,
      })
      step.check('taken out', '1,-1', changed.map(units).join(), 'settled')
      const [one, two] = [await payer.balance(), await payee.balance()]
      step.check(
        'everything still in private balances, added up',
        '9',
        units(one.ready + one.arrived + two.ready + two.arrived),
        'our program',
      )
      step.check('the coins the contract holds', '9', units(await chain.balance(coin.contract, token.id)), 'read')
      step.check(
        'taking out more than there is',
        'refused',
        (await reasonFor(async () => payee.takeOut(100n * ONE, auditor.publicKey)).catch(e => {
          if (/exceeds/.test(String(e))) return 'refused'
          throw e
        })) || 'allowed',
        'our program',
      )
      step.check('secrets our program tried to write in this report', 0, trip.leaks, 'our program')
    })
    trip.limits.push(
      'This is a preview. We have not seen an audit of the library, and nobody has audited how we use it. We would not put real money in it.',
      "The library's author put these contracts on the test network. Their checking keys match the ones OpenZeppelin published, but we did not rebuild the contracts from source.",
      'Only the amount is hidden. Who paid whom, when, and what goes in and out of the private token are public.',
      'The auditor can read every amount, for good. Here the auditor is us, with a key made for this trip and then forgotten.',
      'A stranger who checks this report can confirm the payment and the refusals on Stellar. That the amount was right is only our word, because showing it would end the secret.',
      'All the people in this trip are us.',
    )
  },
}

/** Whether an amount appears anywhere in the public record of a transaction: what was asked, what changed, and what was announced. */
async function mentions(chain: Chain, hash: string, atoms: bigint) {
  const found = await chain.server.getTransaction(hash)
  if (found.status !== 'SUCCESS') throw new Error(`${hash} cannot be looked up`)
  const record = Buffer.concat([
    Buffer.from(found.envelopeXdr.toXDR('base64'), 'base64'),
    Buffer.from(found.resultMetaXdr.toXDR('base64'), 'base64'),
  ])
  const number = Buffer.alloc(8)
  number.writeBigUInt64BE(atoms)
  return record.includes(number)
}
