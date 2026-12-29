import type { Journey } from './journey.ts'
import { EURC, ONE, USDC, XLM, bestWay, readiness, sellExactly, strictSend, takeDollar, units } from './money.ts'
import { AppFault } from './fault.ts'
import { realCoins } from './real.ts'
import { leastOf, worthOf } from './worth.ts'

/** R02. One dollar through Stellar's own exchange, and home again. */
export const currency: Journey = {
  id: 'R02',
  name: 'Change money',
  apps: ["Stellar's own exchange", 'Circle USDC', 'Circle EURC'],
  about:
    "One Circle test dollar is changed on Stellar's own exchange and changed back. Then we look at the real dollar coins on Stellar, read-only.",
  steps: [
    { name: 'dollar', app: "Stellar's own exchange", what: 'Buy exactly one test dollar' },
    { name: 'euro', app: 'Circle EURC', what: 'Change the dollar into euros' },
    { name: 'out', app: "Stellar's own exchange", what: 'Change the dollar into XLM' },
    { name: 'home', app: "Stellar's own exchange", what: 'Change all of it back into dollars' },
    { name: 'floor', app: "Stellar's own exchange", what: 'Ask for a price nobody offers, and be turned down' },
    {
      name: 'coins',
      app: 'The real network, read-only',
      what: 'Check which real dollar coins are what they say, and whether you could get out of them',
    },
  ],
  async run(trip, kit) {
    const { who, atoms } = await takeDollar(trip, EURC)
    const me = who.publicKey()

    // A market that does not exist is a result, not something to work around.
    const euros = await trip.step('euro', async step => {
      const { way, raw } = await bestWay(USDC, EURC, { send: atoms })
      const { way: xlm } = await bestWay(XLM, EURC, { send: 10n * ONE })
      const worth = await worthOf(kit, USDC, EURC, atoms)
      await step.see({ offered: raw, tenXlmWouldBuy: xlm ? `${units(xlm.receive)} EURC` : 'nothing' })
      if (!way)
        return void (await step.notHere(
          `nobody on the test exchange gives euros for a dollar today${xlm ? `, and 10 XLM would buy only ${units(xlm.receive)} EURC` : ''}. The real network has this market, and we watch it there`,
        ))
      if (worth && way.receive < leastOf(worth))
        return void (await step.notHere(
          `the test exchange gives ${units(way.receive)} EURC for a dollar that is worth ${units(worth)}. We never take a price like that. The real network has this market, and we watch it there`,
        ))
      return sellExactly(step, who, USDC, EURC, atoms, way, worth)
    })

    const [from, held] = euros ? [EURC, euros] : [USDC, atoms]
    const xlm = await trip.step('out', async step => {
      const { way, raw } = await bestWay(from, XLM, { send: held })
      if (!way) throw new AppFault(`there is no way from ${from.code} to XLM`)
      await step.see({ offered: raw })
      return sellExactly(step, who, from, XLM, held, way, await worthOf(kit, from, XLM, held))
    })
    const back = await trip.step('home', async step => {
      const { way, raw } = await bestWay(XLM, USDC, { send: xlm })
      if (!way) throw new AppFault('there is no way from XLM back to dollars')
      const ready = await readiness(me, USDC)
      await step.see({ offered: raw, ready })
      step.check('the account may hold USDC', true, ready.canHold, 'read')
      step.check('it has no offers it could trade against by mistake', 0, ready.ownOffers, 'read')
      return sellExactly(step, who, XLM, USDC, xlm, way, await worthOf(kit, XLM, USDC, xlm))
    })

    trip.handOn(back)

    await trip.step('floor', async step => {
      const { way } = await bestWay(USDC, XLM, { send: ONE / 10n })
      if (!way) throw new AppFault('there is no way from USDC to XLM')
      const impossible = way.receive * 2n
      await step.see({ estimate: `${units(way.receive)} XLM`, askedFor: `${units(impossible)} XLM` })
      await step.sendToFail(
        {
          from: who,
          classic: [strictSend(me, USDC, XLM, ONE / 10n, impossible, way.through)],
          watch: [
            [me, USDC],
            [me, XLM],
          ],
          protectedBy: "Stellar's own limit",
        },
        'pathPaymentStrictSendUnderDestmin',
      )
    })

    await trip.step('coins', async step => {
      const seen = await realCoins(kit, 'stablecoin')
      await step.see(Object.fromEntries(seen.map(c => [c.code, c])))
      step.check('real coins we could look up', seen.length, seen.filter(c => c.holders !== null).length, 'read')
    })

    trip.limits.push(
      `Test coins have no real value, and test prices are not real prices. This dollar came back as ${units(back)}, which says nothing about profit.`,
      "On Stellar's own exchange our guard contract cannot step in. The smallest acceptable amount is written into the transaction, and the network itself enforces it.",
      'The test dollar was bought with free test XLM. Nobody paid for it.',
    )
  },
}
