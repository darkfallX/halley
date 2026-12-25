import type { x402Client } from '@x402/core/client'
import { decodePaymentSignatureHeader } from '@x402/core/http'
import type { PaymentRequired } from '@x402/core/types'
import { AppFault } from './fault.ts'
import { patiently } from './patience.ts'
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
/** Signs an approval for these terms. Nobody has seen one that we could not finish, so it is safe to start again. */
export const sign = (
  wallet: Pick<x402Client, 'createPaymentPayload'>,
  terms: PaymentRequired,
  patience?: Parameters<typeof patiently>[1],
) =>
  patiently(
    () =>
      wallet.createPaymentPayload(terms).catch((error: unknown) => {
        // x402's library tries it out once it is signed. On a very slow connection it has already run out by then.
        const late = /Auth, InvalidInput/.test(String(error))
        throw late ? new Error('our connection was so slow that an approval ran out while we signed it') : error
      }),
    patience,
  )

const [APPROVALS, TRIES] = [3, 80]
/** Not paid yet, and nothing is lost by asking again. */
const NOT_YET = ['STILL_SETTLING', 'EXPIRED', 'NOT_VALID', 'NO_ANSWER']

/**
 * Pays for one thing over x402. The payment service can accept an approval and still not send it before it runs out. After
 * that it can never be used, and only then is another one signed, so nothing can be paid twice.
 */
export async function payFor({ ask, approve, ledger, pauseMs = 3_000 }: Buyer) {
  let accepted = 0
  /** Why the payment service did not send it, in its own words. */
  let said = ''
  for (let approvals = 1; ; approvals++) {
    const payment = await approve()
    const { until } = paymentIn(String(decodePaymentSignatureHeader(payment).payload.transaction))!
    let taken = false
    for (let tries = 1; ; tries++) {
      const { status, body } = await ask(payment)
      said = body.service ?? said
      if (status === 200) return { body, payment, approvals, said }
      if (!NOT_YET.includes(body.code) || tries === TRIES) throw new Error(`the shop answered ${status}: ${body.message}`)
      if (body.code === 'STILL_SETTLING') taken = true
      else if ((await ledger()) > until + 5) {
        accepted += taken ? 1 : 0
        if (approvals < APPROVALS) break
        if (accepted === APPROVALS)
          throw new AppFault(
            `x402's payment service accepted our payment ${APPROVALS} times and never sent it${said && `. It said: ${said}`}`,
          )
        throw new Error(`the shop answered ${status}: ${body.message}`)
      }
      await new Promise(done => setTimeout(done, pauseMs))
    }
  }
}
