import { digest } from '@orbit/domain'
import { type Campaign, type Grant, type Trust, campaignDigest, granted } from './campaign.ts'
import { type Books, type Totals, isOpen, totals } from './books.ts'
import { type Plan, ROUTES, floorOf, planDigest } from './payment.ts'

/** What was seen on the network just before a lap. `record` is the fingerprint of everything behind it. */
export type Evidence = {
  at: number
  route: string
  amount: string
  safe: boolean
  why: string | null
  returned: string | null
  changed: string[]
  problems: string[]
  record: string
}
/** The operator signs a plan that carries this, so not one word of what was seen can be changed afterwards. */
export const evidenceDigest = (e: Evidence) => digest('canary/evidence', e)
/** The account as it is now. `spendableXlm` leaves out what Stellar keeps back and what is promised to open offers. */
export type Holdings = {
  at: number /** What time the network's own server says it is. */
  theirClock: number
  account: string
  usdc: string
  spendableXlm: string
  sequence: string
  frozen: boolean
  othersCanSign: boolean
}
export type Ask = {
  campaign: Campaign
  trust: Trust
  grants: Grant[]
  /** The fingerprint of the list of coins and contracts we use now. */
  manifest: string
  plan: Plan
  evidence: Evidence
  holdings: Holdings | null
  books: ReturnType<Books['read']>
  now: number
}
export type Denial = { rule: string; why: string }
export class Denied extends Error {
  readonly reasons: Denial[]
  constructor(reasons: Denial[]) {
    super(reasons.map(r => r.why).join('; '))
    this.reasons = reasons
  }
}

const MINUTE = 60_000
/** The most a payment may be good for, whatever a campaign says. Unsent payments then die by themselves. */
const LONGEST_TO_LAND = 120
/** The oldest look at the market that may ever be used. */
const OLDEST_EVIDENCE = 120
/** A clock further off than this could bring an expired approval back to life. */
const CLOCK_OFF = 30_000

/** Every reason not to fly this lap. Only an empty list is a yes, and anything we do not know counts as a no. */
export function deny(a: Ask): Denial[] {
  const { campaign: c, plan: p, now } = a
  const no: Denial[] = []
  const must = (ok: boolean, rule: string, why: string) => {
    if (!ok) no.push({ rule, why })
  }
  const max = (used: bigint, limit: string, rule: string, what: string) =>
    must(
      BigInt(limit) > 0n && used <= BigInt(limit),
      rule,
      BigInt(limit) > 0n ? `${what} would be ${used}, over the limit of ${limit}` : `the limit for ${what} is zero`,
    )

  // The rules, and who agreed to them.
  must(c.enabled, 'switch', 'real money is switched off')
  must(c.id !== null, 'campaign', 'the campaign has no name')
  must(p.campaign === campaignDigest(c), 'campaign', 'the plan was made for other rules')
  must(p.network === c.network, 'network', `the plan is for ${p.network}, and the campaign is for ${c.network}`)
  must(
    c.manifest !== null && c.manifest === a.manifest,
    'manifest',
    c.manifest ? 'the list of coins has changed since it was approved' : 'nobody has approved the list of coins',
  )
  const [from, until] = [c.startsAt ? Date.parse(c.startsAt) : Infinity, c.expiresAt ? Date.parse(c.expiresAt) : -Infinity]
  must(now >= from, 'dates', c.startsAt ? 'the campaign has not started' : 'the campaign has no start')
  must(now < until, 'dates', c.expiresAt ? 'the campaign has expired' : 'the campaign has no end')
  const { approver, operator } = a.trust
  must(approver !== null && operator !== null, 'people', 'nobody has been named to approve this')
  must(
    approver === null || new Set([approver, operator, c.account]).size === 3,
    'people',
    'the approver, the operator and the account must be three different keys',
  )
  must(
    approver !== null && granted(a.grants, 'campaign', campaignDigest(c), approver, now),
    'approval',
    'the approver has not signed these rules',
  )
  must(
    operator !== null && granted(a.grants, 'lap', planDigest(p), operator, now),
    'approval',
    'the operator has not signed this exact lap',
  )

  // The payment.
  must(
    c.account !== null && p.account === c.account,
    'account',
    c.account ? 'the plan pays from another account' : 'no account has been chosen',
  )
  must(
    c.destination !== null && p.destination === c.destination,
    'receiver',
    c.destination ? 'the plan pays somebody else' : 'no receiver has been chosen',
  )
  must(c.routes.includes(p.route) && p.route in ROUTES, 'route', `route ${p.route} has not been approved`)
  const [amount, floor, fee] = [BigInt(p.amount), BigInt(p.floor), BigInt(p.maxFee)]
  must(amount > 0n, 'amount', 'the amount is not above zero')
  max(amount, c.limits.principal, 'amount', 'the amount')
  must(
    c.limits.lapLossBps > 0 &&
      c.limits.lapLossBps < 10_000 &&
      floor <= amount &&
      floor >= floorOf(amount, Math.min(c.limits.lapLossBps, 9_999)),
    'floor',
    'the payment allows a bigger loss than the rules do',
  )
  max(fee, c.limits.feePerLap, 'fee', 'the fee')
  const toLand = Math.min(c.limits.secondsToLand, LONGEST_TO_LAND)
  must(
    p.notAfter * 1_000 > now && p.notAfter * 1_000 <= now + toLand * 1_000 && p.notAfter * 1_000 <= until,
    'deadline',
    'the payment is out of date, or would stay good for too long',
  )

  // What we saw.
  const e = a.evidence
  must(
    evidenceDigest(e) === p.evidence && e.route === p.route && e.amount === p.amount,
    'evidence',
    'the look at the market was for something else',
  )
  const age = now - e.at
  must(
    c.limits.evidenceAgeSeconds > 0 && age >= 0 && age <= Math.min(c.limits.evidenceAgeSeconds, OLDEST_EVIDENCE) * 1_000,
    'evidence',
    'the look at the market is too old',
  )
  must(e.safe, 'market', `the market does not look safe now${e.why ? `: ${e.why}` : ''}`)
  must(e.returned !== null && BigInt(e.returned) >= floor, 'market', 'the market would pay back less than the rules allow')
  must(!e.changed.length, 'code', `the code changed in ${e.changed.join(', ')}`)
  must(!e.problems.length, 'evidence', `we could not see everything: ${e.problems.join('; ')}`)
  const h = a.holdings
  if (!h) must(false, 'balance', 'the account has not been looked at')
  else {
    must(
      h.account === p.account && now - h.at >= 0 && now - h.at <= MINUTE,
      'balance',
      'the look at the account is out of date, or of another account',
    )
    must(Math.abs(h.theirClock - h.at) <= CLOCK_OFF, 'clock', "this computer's clock is wrong")
    must(!h.frozen, 'balance', 'the account may not hold or send this coin')
    must(!h.othersCanSign, 'balance', 'another key can also sign for this account')
    must(BigInt(h.usdc) >= amount && BigInt(h.spendableXlm) >= fee, 'balance', 'the account does not hold enough')
    must(BigInt(h.sequence) + 1n === BigInt(p.sequence), 'balance', 'the account has sent something since this was planned')
  }

  // The money so far, from the books.
  const { laps, stopped, newest } = a.books
  const sum: Totals = totals(laps, p.network, now)
  must(stopped === null, 'stopped', `a stop is in force: ${stopped}`)
  must(now >= newest, 'clock', 'the clock is behind the books')
  // The account counts its own payments on Stellar, where nobody can edit it. So lost books, or a payment made by somebody
  // else with the key, show up here.
  const begun = c.startsFrom
  must(
    begun.books !== null && a.books.marks.has(begun.books),
    'books',
    begun.books ? 'the books are not the ones that the approver saw' : 'nobody has looked at the books',
  )
  const landed = laps
    .filter(l => l.plan.network === p.network && l.plan.account === p.account && ['confirmed', 'reconciled', 'failed'].includes(l.state))
    .map(l => BigInt(l.plan.sequence))
  const expected = begun.sequence === null ? null : [BigInt(begun.sequence), ...landed].reduce((x, y) => (x > y ? x : y))
  must(
    expected !== null && (!h || BigInt(h.sequence) === expected),
    'books',
    expected === null ? "the account's number was not written down" : 'the account has sent something that is not in the books',
  )
  must(!laps.some(l => l.id === planDigest(p)), 'repeat', 'this exact lap is already in the books')
  must(sum.open < c.limits.lapsAtOnce, 'at once', c.limits.lapsAtOnce ? 'another lap is still open' : 'the limit for laps at once is zero')
  max(sum.exposure + amount, c.limits.openExposure, 'exposure', 'the money out at once')
  max(sum.dayTurnover + amount, c.limits.dailyTurnover, 'turnover', 'the money moved in 24 hours')
  max(sum.dayLoss + amount - floor, c.limits.dailyLoss, 'loss', 'the worst loss in 24 hours')
  max(sum.totalLoss + amount - floor, c.limits.totalLoss, 'loss', 'the worst loss altogether')
  max(sum.dayFees + fee, c.limits.dailyFees, 'fee', 'the fees in 24 hours')
  const same = laps.filter(l => l.plan.campaign === p.campaign && l.state !== 'expired')
  if (c.kind === 'one lap') must(!same.length, 'laps', 'this campaign was for one lap, and it has been used')
  else {
    must(same.length < c.limits.laps, 'laps', 'this campaign has used all of its laps')
    // Every lap counts here, so new rules do not shorten the wait.
    must(
      c.limits.minutesApart > 0 && laps.every(l => now - l.at >= c.limits.minutesApart * MINUTE),
      'laps',
      'it is too soon after the last lap',
    )
    const first = laps.some(
      l =>
        l.kind === 'one lap' &&
        l.state === 'reconciled' &&
        l.plan.network === p.network &&
        l.plan.account === p.account &&
        l.plan.route === p.route,
    )
    must(first, 'laps', 'a single approved lap must come home on this route first')
  }
  must(!laps.some(l => isOpen(l) && l.changedAt < now - 10 * MINUTE), 'unresolved', 'an older lap was never settled')
  return no
}
