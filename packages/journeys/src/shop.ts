import type { KeyObject } from 'node:crypto'
import { Address, TransactionBuilder, scValToNative } from '@stellar/stellar-sdk'
import { HTTPFacilitatorClient } from '@x402/core/server'
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http'
import type { PaymentPayload, PaymentRequirements, SettleResponse } from '@x402/core/types'
import type { OrderRow, Store } from '@orbit/db'
import { canonical } from '@orbit/domain'
import { sealBundle } from '@orbit/evidence'
import { type Chain, TESTNET } from '@orbit/stellar'
import { withoutPage } from './fault.ts'
import { ONE, USDC, horizon } from './money.ts'

/** x402's own public service. It checks a payment, sends it, and pays the network fee. It cannot change where the money goes. */
export const FACILITATOR = 'https://x402.org/facilitator'
export const REPORT_PRICE = ONE / 20n
const SECONDS = 60
/** How often we ask the payment service to send one and the same payment. */
const PASSES = 5

export type Payment = {
  coin: string
  from: string
  to: string
  atoms: bigint /** Makes this one approval different from every other. */
  nonce: bigint /** The last ledger it can be used in. */
  until: number
}
/** Reads what a transaction really pays, whatever anyone says about it. Null unless it is one plain transfer, approved by the payer alone. */
export function paymentIn(envelope: string): Payment | null {
  try {
    const parsed = TransactionBuilder.fromXDR(envelope, TESTNET.passphrase)
    const { operations } = 'innerTransaction' in parsed ? parsed.innerTransaction : parsed
    const [op] = operations
    if (
      operations.length !== 1 ||
      op?.type !== 'invokeHostFunction' ||
      op.func.type !== 'hostFunctionTypeInvokeContract' ||
      op.auth?.length !== 1
    )
      return null
    const { contractAddress, functionName, args } = op.func.invokeContract
    const { credentials, rootInvocation } = op.auth[0]!
    const signed =
      credentials.type === 'sorobanCredentialsAddress'
        ? credentials.address
        : credentials.type === 'sorobanCredentialsAddressV2'
          ? credentials.addressV2
          : null
    if (!signed || String(functionName) !== 'transfer' || args.length !== 3 || rootInvocation.subInvocations.length) return null
    const [from, to, atoms] = args.map(a => scValToNative(a) as unknown) as [string, string, bigint]
    return {
      coin: Address.fromScAddress(contractAddress).toString(),
      from,
      to,
      atoms,
      nonce: BigInt(signed.nonce),
      until: signed.signatureExpirationLedger,
    }
  } catch {
    return null
  }
}
const markOf = (p: Payment) => `${p.from}:${p.nonce}`

/** A payment that has already happened, looked up in Stellar's public history. */
export async function paymentOf(hash: string) {
  const found = await horizon<{ successful: boolean; envelope_xdr: string }>(`/transactions/${hash}`)
  return found?.successful ? paymentIn(found.envelope_xdr) : null
}

export type Reply = { status: number; headers: Record<string, string>; body: Record<string, unknown> }
type Facilitator = Pick<HTTPFacilitatorClient, 'verify' | 'settle'>

type ShopOptions = {
  store: Store
  chain: Pick<Chain, 'ledger' | 'settle'>
  payTo: string
  key: KeyObject
  facilitator?: Facilitator /** Finds a payment to us by its mark. */
  find?: (mark: string) => Promise<string | null>
}

/** Sells signed reports over x402. One order number is charged at most once, whatever gets lost on the way. */
export class PaidReports {
  readonly #o: ShopOptions
  readonly #facilitator: Facilitator
  constructor(o: ShopOptions) {
    this.#o = o
    this.#facilitator = o.facilitator ?? new HTTPFacilitatorClient({ url: FACILITATOR })
  }

  get terms(): PaymentRequirements {
    return {
      scheme: 'exact',
      network: 'stellar:testnet',
      asset: USDC.contract,
      amount: REPORT_PRICE.toString(),
      payTo: this.#o.payTo,
      maxTimeoutSeconds: SECONDS,
      extra: { areFeesSponsored: true },
    }
  }

  async sell(o: { order: string; report: string; url: string; payment?: string | undefined }): Promise<Reply> {
    const { store } = this.#o
    const report = await store.capacity<{ network: string }>(o.report)
    if (!report) return { status: 404, headers: {}, body: { code: 'NO_SUCH_ANSWER', message: 'there is no such report' } }
    const ask = (code: string, message: string): Reply => ({
      status: 402,
      headers: {
        'payment-required': encodePaymentRequiredHeader({
          x402Version: 2,
          error: code,
          resource: { url: o.url, description: `Signed capacity report, content ${report.digest}`, mimeType: 'application/json' },
          accepts: [this.terms],
        }),
      },
      body: { code, message },
    })
    const order = await this.#settled(await store.openOrder(o.order, `capacity/${o.report}`, REPORT_PRICE.toString()))
    if (order.state === 'paid') return paid(order)
    if (order.state === 'paying') return waiting()
    if (!o.payment) return ask('PAYMENT_REQUIRED', `this costs ${Number(REPORT_PRICE) / 1e7} test USDC`)

    let offered: PaymentPayload
    try {
      offered = decodePaymentSignatureHeader(o.payment)
    } catch {
      return ask('UNREADABLE', 'that payment cannot be read')
    }
    const wrong = this.#problem(offered)
    if (typeof wrong === 'string') return ask(wrong, WRONG[wrong])
    if ((await store.orderPaidBy(markOf(wrong))) !== null) return ask('PAYMENT_USED', 'this payment was already used for another order')
    if ((await this.#o.chain.ledger()) > wrong.until) return ask('EXPIRED', 'that approval ran out before it was used, so sign a new one')
    const verdict = await this.#facilitator
      .verify(offered, this.terms)
      .catch((error: unknown) => ({ isValid: false, invalidReason: null, problem: error }))
    if (!verdict.isValid)
      return verdict.invalidReason
        ? ask('NOT_VALID', `the payment service said: ${verdict.invalidReason}`)
        : { status: 503, headers: {}, body: { code: 'NO_ANSWER', message: 'the payment service did not answer, and nothing was charged' } }

    // From here on it may be charged, so it is written down first.
    if (!(await store.startPaying(o.order, markOf(wrong), wrong.until))) return waiting()
    return this.#passOn(offered, wrong.until, o.order)
  }

  /**
   * Has it sent. The service can accept a payment and still not send it, so then it is asked again while the approval lasts.
   * Stellar takes the same approval only once, so nothing can be paid twice.
   */
  async #passOn(offered: PaymentPayload, until: number, id: string): Promise<Reply> {
    const { store, chain } = this.#o
    let said = ''
    for (let pass = 1; ; pass++) {
      const answer = await this.#facilitator
        .settle(offered, this.terms)
        .catch((error: Partial<SettleResponse> & Error) => ({ ...error, errorReason: error.errorReason ?? error.message, success: false }))
      said = withoutPage(answer.errorReason ?? '').slice(0, 200) || said
      const order = await this.#settled((await store.order(id))!, answer.transaction || undefined)
      if (order.state === 'paid') return paid(order, said)
      if (order.state !== 'paying' || answer.success || pass === PASSES || (await chain.ledger()) > until) return waiting(said)
    }
  }

  /** Settles what a crash left open, even if the buyer never comes back. Says how each one ended. */
  async catchUp() {
    const found = []
    for (const order of await this.#o.store.ordersBeingPaid()) found.push({ order: order.id, state: (await this.#settled(order)).state })
    return found.filter(o => o.state !== 'paying')
  }

  /** Our own reading of the payment. The payment service checks it again afterwards. */
  #problem(offered: PaymentPayload): keyof typeof WRONG | Payment {
    const { terms } = this
    if ((['scheme', 'network', 'asset', 'amount', 'payTo'] as const).some(k => offered.accepted?.[k] !== terms[k])) return 'OTHER_TERMS'
    const real = paymentIn(String(offered.payload?.transaction ?? ''))
    if (!real) return 'UNREADABLE'
    if (real.coin !== terms.asset || real.to !== terms.payTo) return 'WRONG_PAYMENT'
    return real.atoms === BigInt(terms.amount) ? real : 'UNDERPAID'
  }

  /** Never guesses. Paid once Stellar shows the money, open again only once that payment can no longer happen. */
  async #settled(order: OrderRow, hint?: string): Promise<OrderRow> {
    const { store, chain, key } = this.#o
    if (order.state !== 'paying') return order
    const mark = order.payment_digest!
    // The ledger is read before we look, so a payment landing in between is still found next time.
    const now = await chain.ledger()
    if (hint) await chain.settle(hint, Math.floor(Date.now() / 1000) + SECONDS)
    const hash = await (this.#o.find ?? (m => findPayment(this.#o.payTo, m)))(mark)
    if (hash) {
      const { id, body } = (await store.capacity<{ network: string }>(order.item.split('/')[1]!))!
      await store.finishOrder(
        order.id,
        mark.split(':')[0]!,
        hash,
        sealBundle({ runId: id, network: body.network }, { 'capacity.json': canonical(body) }, key),
      )
    } else if (now > order.valid_until! + 5) await store.stopPaying(order.id)
    return (await store.order(order.id))!
  }
}
const WRONG = {
  UNREADABLE: 'that payment cannot be read',
  OTHER_TERMS: 'those are not our terms',
  WRONG_PAYMENT: 'that pays someone else, or in another coin',
  UNDERPAID: 'the transaction does not pay the price',
}
/** `said` is why the payment service did not send it at first, in its own words. */
const waiting = (said = ''): Reply => ({
  status: 409,
  headers: { 'retry-after': '3' },
  body: {
    code: 'STILL_SETTLING',
    message: 'your payment is on its way. Ask again with the same order number, and do not pay again',
    ...(said && { service: said }),
  },
})
const paid = (order: OrderRow, said = ''): Reply => ({
  status: 200,
  headers: {
    'payment-response': encodePaymentResponseHeader({
      success: true,
      transaction: order.tx_hash!,
      network: 'stellar:testnet',
      payer: order.payer!,
    }),
  },
  body: { order: order.id, transaction: order.tx_hash, report: order.answer, ...(said && { service: said }) },
})

/** The newest payments to one account. Horizon lists contract transfers here too. */
async function findPayment(to: string, mark: string): Promise<string | null> {
  for (let wait = 0; wait < 4; wait++) {
    const page = await horizon<{
      _embedded: { records: { transaction_successful: boolean; transaction_hash: string; transaction?: { envelope_xdr: string } }[] }
    }>(`/accounts/${to}/payments?order=desc&limit=100&join=transactions`)
    for (const r of page?._embedded.records ?? []) {
      const payment = r.transaction_successful && r.transaction ? paymentIn(r.transaction.envelope_xdr) : null
      if (payment && markOf(payment) === mark) return r.transaction_hash
    }
    // Horizon is a few seconds behind the network.
    await new Promise(done => setTimeout(done, 1_500))
  }
  return null
}
