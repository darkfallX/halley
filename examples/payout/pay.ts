/** A payout program that asks first. Run: node examples/payout/pay.ts --amount 2500 [--from USDC --to EURC] [--maxLoss 0.5] [--server URL]
 *  Without --server it asks the public copy, so it runs without starting anything. */
import { parseArgs } from 'node:util'
// In your own app: import { Halley, mayPay } from 'halley-sdk'. Loaded from its file here, this runs right after git clone.
import { Halley, mayPay } from '../../packages/sdk/src/index.ts'

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'https://orbitapi-production-374bf4ee.up.railway.app' },
    from: { type: 'string', default: 'USDC' },
    to: { type: 'string', default: 'EURC' },
    amount: { type: 'string', default: '2500' },
    maxLoss: { type: 'string', default: '0.5' },
  },
})
const { server, ...payout } = values
console.log(`May ${payout.amount} ${payout.from} go out as ${payout.to} now?\n`)
const answer = await mayPay(new Halley(server), payout)
console.log(`${answer.pay ? 'Yes' : 'Not now'}. ${answer.why}`)
if (answer.pay) {
  console.log(`Minimum for this quote: ${answer.atLeast} ${payout.to}.`)
  console.log(
    answer.contract
      ? `Check actual delivery when calling ${answer.contract}.`
      : 'Use this minimum as destMin on a strict-send path payment.',
  )
  console.log(`The way: ${answer.path.map(c => (c.issuer ? `${c.code}:${c.issuer}` : c.code)).join(' > ')}`)
}
console.log('\nNothing was sent. This is where your own payment code would start.')
// 0 is yes, 2 is no. A script can wait for a yes.
process.exitCode = answer.pay ? 0 : 2
