import { BPS, digest, formatUnits, mulDivCeil } from '@orbit/domain'
import { Account, Asset, Memo, Operation, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { type Network, PASSPHRASE } from './campaign.ts'

export type Coin = 'USDC' | 'EURC' | 'XLM'
/** Who issues each coin. XLM is Stellar's own, so nobody does. */
export type Issuers = Record<Coin, string | null>
/**
 * Laps that leave as USDC and come home as USDC inside one payment. Stellar runs the whole payment or none of it, so the
 * dollar can never be left halfway, and `floor` is the most that can be lost. Any other path is refused.
 */
export const ROUTES: Record<string, { name: string; through: Coin[] }> = {
  C01: { name: 'Out into XLM and home', through: ['XLM'] },
  C02: { name: 'Out through euros and XLM, and home', through: ['EURC', 'XLM'] },
}

/** Everything about one lap, fixed before anybody says yes to it. */
export type Plan = {
  network: Network
  campaign: string
  route: string
  account: string
  destination: string
  issuers: Issuers
  amount: string
  /** Less than this coming home cancels the whole payment. */
  floor: string
  maxFee: string
  sequence: string
  /** Unix seconds. After this the network itself refuses the payment. */
  notAfter: number
  /** The fingerprint of the look at the market that this was based on. */
  evidence: string
}
export const planDigest = (p: Plan) => digest('canary/plan', p)
export const floorOf = (amount: bigint, lossBps: number) => mulDivCeil(amount, BPS - BigInt(lossBps), BPS)

/** An address that no key can sign for. A rehearsal uses it when it has been given no account. */
export const NOBODY = StrKey.encodeEd25519PublicKey(Buffer.alloc(32))

const asset = (coin: Coin, issuers: Issuers) => {
  const issuer = issuers[coin]
  if ((coin === 'XLM') !== (issuer === null)) throw new Error(`wrong issuer for ${coin}`)
  return issuer ? new Asset(coin, issuer) : Asset.native()
}

/** Writes the payment. It is not signed. */
export function write(plan: Plan): string {
  const route = ROUTES[plan.route]
  if (!route) throw new Error(`unknown route ${plan.route}`)
  const usdc = asset('USDC', plan.issuers)
  return new TransactionBuilder(new Account(plan.account, (BigInt(plan.sequence) - 1n).toString()), {
    fee: plan.maxFee,
    networkPassphrase: PASSPHRASE[plan.network],
    timebounds: { minTime: 0, maxTime: plan.notAfter },
    memo: Memo.hash(planDigest(plan)),
  })
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: usdc,
        sendAmount: formatUnits(BigInt(plan.amount), 7),
        destination: plan.destination,
        destAsset: usdc,
        destMin: formatUnits(BigInt(plan.floor), 7),
        path: route.through.map(c => asset(c, plan.issuers)),
      }),
    )
    .build()
    .toXDR()
}

/**
 * Reads a finished payment as a stranger would and lists every way it differs from the plan. An empty list means
 * that it does what was approved and nothing else.
 */
export function review(bytes: string, plan: Plan): string[] {
  let tx: Transaction
  try {
    const read = TransactionBuilder.fromXDR(bytes, PASSPHRASE[plan.network])
    if (!(read instanceof Transaction)) return ['it is wrapped inside another payment']
    tx = read
  } catch {
    return ['it cannot be read']
  }
  const wrong: string[] = []
  const same = (what: string, found: unknown, wanted: unknown) => {
    if (found !== wanted) wrong.push(`${what} is ${found}, and the plan says ${wanted}`)
  }
  same('the account', tx.source, plan.account)
  same('the sequence number', tx.sequence, plan.sequence)
  same('the highest fee', tx.fee, plan.maxFee)
  same('the last moment it can land', tx.timeBounds?.maxTime, String(plan.notAfter))
  same('the first moment it can land', tx.timeBounds?.minTime, '0')
  same('the note', tx.memo.type === 'hash' ? Buffer.from(tx.memo.value as Uint8Array).toString('hex') : tx.memo.type, planDigest(plan))
  same('the number of steps', tx.operations.length, 1)
  if (tx.signatures.length) wrong.push('somebody has already signed it')
  const step = tx.operations[0]
  if (step?.type !== 'pathPaymentStrictSend') return [...wrong, `the step is ${step?.type ?? 'missing'}`]
  const name = (a: Asset) => (a.isNative() ? 'XLM' : `${a.getCode()}:${a.getIssuer()}`)
  const wanted = (coin: Coin) => (plan.issuers[coin] ? `${coin}:${plan.issuers[coin]}` : coin)
  same("the step's own account", step.source, undefined)
  same('the receiver', step.destination, plan.destination)
  same('the coin sent', name(step.sendAsset), wanted('USDC'))
  same('the amount sent', step.sendAmount, formatUnits(BigInt(plan.amount), 7))
  same('the coin received', name(step.destAsset), wanted('USDC'))
  same('the least that must arrive', step.destMin, formatUnits(BigInt(plan.floor), 7))
  same('the path', step.path.map(name).join(' > '), ROUTES[plan.route]?.through.map(wanted).join(' > '))
  // The fields above are the ones we thought of. Writing it again from the plan catches everything else.
  if (!wrong.length && write(plan) !== bytes) wrong.push('it carries something that the plan does not')
  return wrong
}
