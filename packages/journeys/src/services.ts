import { randomUUID } from 'node:crypto'
import { Keypair } from '@stellar/stellar-sdk'
import { x402Client } from '@x402/core/client'
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from '@x402/core/http'
import type { PaymentRequired } from '@x402/core/types'
import { createEd25519Signer } from '@x402/stellar'
import { ExactStellarScheme } from '@x402/stellar/exact/client'
import { type Bundle, verifyBundle } from '@orbit/evidence'
import type { Journey } from './journey.ts'
import { ONE, USDC, buyExactly, newAccount, units } from './money.ts'
import { FACILITATOR, REPORT_PRICE, paymentOf } from './shop.ts'
import { CHANNEL_CODE, LOOK_ONCE, LOOK_ON_TAB, WAIT, closeTab, openTab } from './tabs.ts'

const CAP = ONE / 10n

/** R06. A program buys from us, three ways: once over x402, once over MPP, and on a running tab. */
export const services: Journey = {
  id: 'R06',
  name: 'Pay for a service, as a program would',
  apps: ['x402', 'MPP', "Stellar's payment channel"],
  about:
    'A program with one test dollar buys a signed report over x402, and live readings over MPP. First it pays for one, then it runs a tab where only the last promise is ever collected. It also tries to pay too little, to pay twice, and to use an old promise again.',
  steps: [
    { name: 'report', app: 'Halley', what: 'Ask how much can safely move on the real network. That report is what we sell' },
    { name: 'dollar', app: "Stellar's own exchange", what: 'The program buys exactly one test dollar' },
    { name: 'price', app: 'x402', what: 'Ask for the signed report without paying' },
    { name: 'short', app: 'x402', what: 'Say it pays the price, but pay a little less' },
    { name: 'pay', app: 'x402', what: 'Pay for the report' },
    { name: 'lost', app: 'x402', what: 'Pretend the answer got lost, and ask again' },
    { name: 'one', app: 'MPP', what: 'Pay for one live reading' },
    { name: 'open', app: "Stellar's payment channel", what: 'Put 0.1 aside for a running tab' },
    { name: 'tab', app: 'MPP', what: 'Take three readings on the tab. Nothing is sent on Stellar' },
    { name: 'cheat', app: 'MPP', what: 'Try to get more readings without paying for them' },
    { name: 'close', app: "Stellar's payment channel", what: 'We collect the last promise, once. The rest goes back' },
    { name: 'after', app: 'MPP', what: 'Try to use the closed tab' },
  ],
  async run(trip, { shop, seller, looks, evidenceKey }) {
    const { chain } = trip
    // Loaded only for this trip: it brings its own toolkit.
    const { Tab, payOnce } = await import('@orbit/metered')
    const us = seller.publicKey()
    // Everyone here asks the same provider, so that nobody is a few ledgers behind the others.
    const rpc = chain.server.serverURL.toString()
    const post = async (path: string, body: object, headers: Record<string, string> = {}) => {
      const answer = await fetch(shop + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      })
      return { status: answer.status, headers: answer.headers, body: (await answer.json()) as Record<string, any> }
    }

    const report = await trip.step('report', async step => {
      const { status, body } = await post('/v1/capacity', { network: 'mainnet', from: 'USDC', to: 'EURC' })
      if (status !== 200) throw new Error(`our own service answered ${status}: ${body.message}`)
      await step.see({ report: body.id, content: body.digest, from: 'USDC', to: 'EURC', on: 'the real network, read-only' })
      return body as { id: string; digest: string }
    })
    const buyer = await newAccount(chain, USDC)
    const me = buyer.publicKey()
    await trip.step('dollar', step => buyExactly(step, buyer, USDC, ONE))

    // x402: the shop names its terms, the program signs a payment for exactly those, and x402's service sends it.
    const wallet = new x402Client().register(
      'stellar:*',
      new ExactStellarScheme(createEd25519Signer(buyer.secret(), 'stellar:testnet'), { url: rpc }),
    )
    const order = randomUUID()
    const buy = (number: string, payment?: string) =>
      post('/v1/paid/reports', { order: number, report: report.id }, payment ? { 'payment-signature': payment } : {})
    const terms: PaymentRequired = await trip.step('price', async step => {
      const { status, headers, body } = await buy(order)
      const asked = decodePaymentRequiredHeader(headers.get('payment-required') ?? '')
      const [offer] = asked.accepts
      await step.see({ order, terms: offer, sells: asked.resource })
      step.check('the shop answers "payment required"', '402 PAYMENT_REQUIRED', `${status} ${body.code}`, 'our program')
      step.check('it asks for test USDC, paid to us', `${USDC.contract} ${us}`, `${offer?.asset} ${offer?.payTo}`, 'our program')
      step.check('the price', units(REPORT_PRICE), units(BigInt(offer!.amount)), 'our program')
      return asked
    })
    await trip.step('short', async step => {
      const [offer] = terms.accepts
      const less = { ...offer!, amount: (REPORT_PRICE - 1n).toString() }
      const signed = await wallet.createPaymentPayload({ ...terms, accepts: [less] })
      const honest = await buy(order, encodePaymentSignatureHeader(signed))
      const lying = await buy(order, encodePaymentSignatureHeader({ ...signed, accepted: offer! }))
      await step.see({ price: units(REPORT_PRICE), offered: units(REPORT_PRICE - 1n) })
      step.check('offering less', '402 OTHER_TERMS', `${honest.status} ${honest.body.code}`, 'our program')
      step.check('saying it is the full price, when it is not', '402 UNDERPAID', `${lying.status} ${lying.body.code}`, 'our program')
      step.check('the program still has', '1', units(await chain.balance(USDC.contract, me)), 'read')
      await step.refused('Our shop, which reads the payment itself instead of believing the buyer')
    })
    const payment = encodePaymentSignatureHeader(await wallet.createPaymentPayload(terms))
    const bought = await trip.step('pay', async step => {
      await step.see({ order, price: units(REPORT_PRICE) })
      const sold = await step.handOver({
        to: "x402's payment service",
        protectedBy: 'The approval itself: this much, to us, once, and only for about a minute',
        order: { order, service: FACILITATOR },
        watch: [[me, USDC]],
        work: async () => {
          for (let tries = 1; ; tries++) {
            const { status, body } = await buy(order, payment)
            if (status === 200) return { hash: body.transaction as string, files: body.report as Bundle }
            if (body.code !== 'STILL_SETTLING' || tries === 30) throw new Error(`the shop answered ${status}: ${body.message}`)
            await new Promise(done => setTimeout(done, 3_000))
          }
        },
      })
      step.check('paid', `-${units(REPORT_PRICE)}`, units(sold.changed[0]!), 'settled')
      const real = await paymentOf(sold.hash)
      step.check('Stellar shows who paid whom', `${me} ${us} ${REPORT_PRICE}`, `${real?.from} ${real?.to} ${real?.atoms}`, 'settled')
      step.check(
        'the report carries our signature, and nothing in it was changed',
        'verified',
        [...new Set(Object.values(verifyBundle(sold.files, evidenceKey)))].join(),
        'our program',
      )
      return sold
    })
    await trip.step('lost', async step => {
      const again = await buy(order)
      await step.see({ order })
      step.check('the same order gives the same report', `200 ${bought.hash}`, `${again.status} ${again.body.transaction}`, 'our program')
      step.check('with the same content', bought.files['manifest.json'], again.body.report?.['manifest.json'], 'our program')
      const reused = await buy(randomUUID(), payment)
      step.check('the same payment cannot buy a second report', '402 PAYMENT_USED', `${reused.status} ${reused.body.code}`, 'our program')
      step.check('nothing more was charged', units(ONE - REPORT_PRICE), units(await chain.balance(USDC.contract, me)), 'read')
    })

    await trip.step('one', async step => {
      await step.see({ price: units(LOOK_ONCE) })
      const sold = await step.handOver({
        to: 'our shop',
        protectedBy: 'The signed transaction: it can do nothing except this payment',
        order: { price: units(LOOK_ONCE) },
        watch: [[me, USDC]],
        work: async () => {
          const got = await payOnce(`${shop}/v1/paid/looks`, buyer.secret(), rpc)
          if (got.status !== 200) throw new Error(`the shop answered ${got.status}: ${JSON.stringify(got.body).slice(0, 200)}`)
          return { hash: got.reference!, got }
        },
      })
      step.check('paid', `-${units(LOOK_ONCE)}`, units(sold.changed[0]!), 'settled')
      step.note({ reading: sold.got.body.digest })
      const twice = await fetch(`${shop}/v1/paid/looks`, { headers: { authorization: sold.got.sent } })
      step.check('the same payment does not buy another', 402, twice.status, 'our program')
    })

    // The tab has its own key, which can only promise what is in it.
    const tabKey = Keypair.random()
    const channel = await trip.step('open', async step => {
      const { value, changed } = await step.send({
        from: buyer,
        call: openTab(me, tabKey.publicKey(), us, CAP),
        watch: [[me, USDC]],
        protectedBy: 'The channel: we can never collect more than what was put in',
      })
      const at = value as string
      step.note({ channel: at, most: units(CAP), waitBeforeTakingItBack: `${WAIT} ledgers, about an hour` })
      step.check('put aside', `-${units(CAP)}`, units(changed[0]!), 'settled')
      step.check("it runs Stellar's channel code", CHANNEL_CODE, await chain.code(at), 'read')
      return at
    })
    const url = `${shop}/v1/paid/looks/${channel}`
    const account = { url, channel, secret: tabKey.secret(), rpc }
    const three = 3n * LOOK_ON_TAB
    const last = await trip.step('tab', async step => {
      let mine = new Tab(account)
      const got = []
      for (let n = 1n; n <= 3n; n++) {
        // Halfway through, the program loses everything except the total it has signed for.
        if (n === 3n) mine = new Tab({ ...account, signed: mine.signed })
        const look = await mine.next(LOOK_ON_TAB)
        step.check(`reading ${n}, for a promise of`, `200 ${units(n * LOOK_ON_TAB)}`, `${look.status} ${units(mine.signed)}`, 'our program')
        got.push(look)
      }
      await step.see({ readings: got.map(g => g.body.digest), promised: units(mine.signed) })
      const kept = await trip.store.vouchers(channel)
      step.check(
        'promises we saved, each larger than the last',
        [1n, 2n, 3n].map(n => units(n * LOOK_ON_TAB)).join(),
        kept.map(v => units(BigInt(v.total))).join(),
        'our program',
      )
      step.check('still in the channel', units(CAP), units(await chain.balance(USDC.contract, channel)), 'read')
      return got[2]!
    })
    await trip.step('cheat', async step => {
      const mine = new Tab({ ...account, signed: three })
      const tries: [string, () => Promise<{ status: number }>][] = [
        ['use the last promise again', () => mine.again(last.sent)],
        ['promise less than before', () => mine.promise(LOOK_ON_TAB)],
        ['promise the same total again', () => mine.promise(three)],
        ['promise more than there is', () => mine.promise(CAP + LOOK_ON_TAB)],
        ['sign with another key', () => new Tab({ ...account, secret: Keypair.random().secret(), signed: three }).next(LOOK_ON_TAB)],
      ]
      await step.see({ holds: units(CAP), promised: units(three) })
      for (const [what, attempt] of tries) step.check(what, 402, (await attempt()).status, 'our program')
      // Otherwise a broken shop that refuses everyone would pass too.
      step.check('an honest promise is still accepted afterwards', 200, (await mine.next(LOOK_ON_TAB)).status, 'our program')
      step.check('promises we hold', 4, (await trip.store.vouchers(channel)).length, 'our program')
      await step.refused("The payment library, and the channel's own code")
    })
    const used = three + LOOK_ON_TAB
    await trip.step('close', async step => {
      const best = await looks.stop(channel)
      const { changed } = await step.send({
        from: seller,
        call: closeTab(channel, best!.total, best!.signature),
        watch: [
          [channel, USDC],
          [me, USDC],
        ],
        protectedBy: "The channel: it pays only against the program's own signature",
      })
      await trip.store.closedTab(channel)
      step.note({
        putAside: units(CAP),
        promised: units(used),
        collected: units(CAP - changed[1]!),
        returned: units(changed[1]!),
        readings: 4,
        transactions: 1,
      })
      step.check('went back to the program', units(CAP - used), units(changed[1]!), 'settled')
      step.check('left the channel', `-${units(CAP)}`, units(changed[0]!), 'settled')
      step.check('the channel says we took', units(used), units((await chain.read(channel, 'withdrawn')) as bigint), 'read')
    })
    await trip.step('after', async step => {
      const { status } = await new Tab({ ...account, signed: used }).next(LOOK_ON_TAB)
      await step.see({ channel })
      step.check('take another reading', 402, status, 'our program')
      step.check('left for us to collect', '0', units(await chain.balance(USDC.contract, channel)), 'read')
      await step.refused('The payment library, and the channel itself')
    })
    trip.limits.push(
      'We are both the shop and the buyer here. This proves that the payments work, not that anyone wants to buy.',
      `Of 1 test dollar, ${units(REPORT_PRICE + LOOK_ONCE + used)} was spent on three payments. The rest stayed with the program.`,
      'The four readings on the tab are promises, not transactions. Only the last one was ever sent to Stellar.',
      "Stellar's payment channel has not been audited, and its authors call it experimental.",
      "The released version of Stellar's payment library (0.7.1) cannot read today's ledgers, so its check of the channel turns everyone away. Stellar has fixed it but not released it yet. Until then we do that one check ourselves.",
      'x402 payments go through a public service run by others. If it stops, that way of paying stops.',
    )
  },
}
