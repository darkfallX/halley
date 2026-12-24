import { type Campaign, type Grant, type Network, PASSPHRASE, type Trust, campaignDigest, granted } from './campaign.ts'
import type { Books } from './books.ts'
import { type Denial, Denied } from './gate.ts'
import { type Plan, planDigest, review } from './payment.ts'
import { type Keypair, TransactionBuilder } from '@stellar/stellar-sdk'

export type Signed = { hash: string; bytes: string }
export type Request = { bytes: string; plan: Plan; campaign: Campaign; grants: Grant[]; now: number }

/**
 * The only thing here that ever holds a key. It trusts nobody: it reads the finished payment itself, checks both signatures
 * itself, and looks for a stop in the books itself.
 *
 * This version has no signer for the real network. That is a line of code and not a setting, so turning real money on takes
 * a reviewed change by the owner.
 */
export class Signer {
  readonly network: Network
  readonly #key: Keypair
  readonly #trust: Trust
  readonly #books: Books
  constructor(o: { network: Network; key: Keypair; trust: Trust; books: Books }) {
    if (o.network !== 'testnet') throw new Denied([{ rule: 'signer', why: 'this version cannot sign for the real network' }])
    this.network = o.network
    this.#key = o.key
    this.#trust = o.trust
    this.#books = o.books
  }

  sign({ bytes, plan, campaign, grants, now }: Request): Signed {
    const no: Denial[] = []
    const must = (ok: boolean, rule: string, why: string) => {
      if (!ok) no.push({ rule, why })
    }
    const { approver, operator } = this.#trust
    must(plan.network === this.network, 'network', `this signer is for ${this.network}, and the plan is for ${plan.network}`)
    must(plan.account === this.#key.publicKey(), 'account', 'this signer does not hold that account')
    must(
      campaign.enabled && plan.campaign === campaignDigest(campaign),
      'campaign',
      'the rules are switched off, or are not the ones the plan was made for',
    )
    must(
      approver !== null && granted(grants, 'campaign', plan.campaign, approver, now),
      'approval',
      'the approver has not signed these rules',
    )
    must(
      operator !== null && granted(grants, 'lap', planDigest(plan), operator, now),
      'approval',
      'the operator has not signed this exact lap',
    )
    must(plan.notAfter * 1_000 > now, 'deadline', 'the payment is out of date')
    for (const why of review(bytes, plan)) no.push({ rule: 'payment', why })
    const { laps, stopped } = this.#books.read()
    must(stopped === null, 'stopped', `a stop is in force: ${stopped}`)
    must(
      laps.find(l => l.id === planDigest(plan))?.state === 'reserved',
      'books',
      'no money has been set aside for this lap, or it was signed before',
    )
    if (no.length) throw new Denied(no)
    const tx = TransactionBuilder.fromXDR(bytes, PASSPHRASE[this.network])
    tx.sign(this.#key)
    return { hash: Buffer.from(tx.hash()).toString('hex'), bytes: tx.toXDR() }
  }
}
