import { decodePaymentSignatureHeader } from '@x402/core/http'
import { AppFault } from './fault.ts'
import { paymentIn } from './shop.ts'

type Answer = { status: number; body: Record<string, any> }
type Buyer = {
  /** Asks the shop, showing this payment. */
  ask: (payment: string) => Promise<Answer>
  /** Signs a new approval for exactly what the shop asked. */
  approve: () => Promise<string>
  ledger: () => Promise<number>
  pauseMs?: number
}
const [APPROVALS, TRIES] = [3, 80]
/** Not paid yet, and nothing is lost by asking again. */
const NOT_YET = ['STILL_SETTLING', 'EXPIRED', 'NOT_VALID', 'NO_ANSWER']

/**
 * Pays for one thing over x402. The payment service can accept an approval and still not send it before it runs out. After
 * that it can never be used, and only then is another one signed, so nothing can be paid twice.
 */
export async function payFor({ ask, approve, ledger, pauseMs = 3_000 }: Buyer) {
  let accepted = 0
  for (let approvals = 1; ; approvals++) {
    const payment = await approve()
    const { until } = paymentIn(String(decodePaymentSignatureHeader(payment).payload.transaction))!
    let taken = false
    for (let tries = 1; ; tries++) {
      const { status, body } = await ask(payment)
      if (status === 200) return { body, payment, approvals }
      if (!NOT_YET.includes(body.code) || tries === TRIES) throw new Error(`the shop answered ${status}: ${body.message}`)
      if (body.code === 'STILL_SETTLING') taken = true
      else if ((await ledger()) > until + 5) {
        accepted += taken ? 1 : 0
        if (approvals < APPROVALS) break
        if (accepted === APPROVALS) throw new AppFault(`x402's payment service accepted our payment ${APPROVALS} times and never sent it`)
        throw new Error(`the shop answered ${status}: ${body.message}`)
      }
      await new Promise(done => setTimeout(done, pauseMs))
    }
  }
}
