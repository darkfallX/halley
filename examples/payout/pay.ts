/** A payout program that asks first. Run: node examples/payout/pay.ts --amount 2500 [--from USDC --to EURC] [--server URL]
 *  Without --server it asks the public copy, so it runs without starting anything. */
import { parseArgs } from 'node:util'
import { Halley } from '@orbit/sdk'
import { mayPay } from './ask.ts'

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'https://orbitapi-production-374bf4ee.up.railway.app' },
    from: { type: 'string', default: 'USDC' },
    to: { type: 'string', default: 'EURC' },
    amount: { type: 'string', default: '2500' },
  },
})
const { server, ...payout } = values
console.log(`Should ${payout.amount} ${payout.from} go out as ${payout.to} now?\n`)
const answer = await mayPay(new Halley(server), payout)
if (answer.pay)
  console.log(
    `Yes, through ${answer.through}. About ${answer.expect} ${payout.to} would arrive, ${answer.loss} a fair price.\n${answer.note}`,
  )
else console.log(`No: ${answer.next}${answer.most ? `. At most ${answer.most} ${payout.from} looked safe` : ''}.\n${answer.why}`)
console.log('\nNothing was sent. This is where your own payment code would start.')
// 0 is yes, 2 is no. A script can wait for a yes.
process.exitCode = answer.pay ? 0 : 2
