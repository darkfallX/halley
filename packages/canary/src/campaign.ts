import { digest, parseAtoms } from '@orbit/domain'
import { Keypair, Networks, StrKey } from '@stellar/stellar-sdk'

export type Network = 'mainnet' | 'testnet'
export const PASSPHRASE: Record<Network, string> = { mainnet: Networks.PUBLIC, testnet: Networks.TESTNET }

/** Whole base units as text. The principal is in the dollar coin, and the fees are in stroops. */
export type Limits = {
  principal: string
  openExposure: string
  dailyTurnover: string
  dailyLoss: string
  totalLoss: string
  feePerLap: string
  dailyFees: string
  lapLossBps: number
  lapsAtOnce: number
  laps: number
  minutesApart: number
  evidenceAgeSeconds: number
  secondsToLand: number
}
/** What one owner allows, for a fixed time. The one we ship is switched off and allows nothing. */
export type Campaign = {
  enabled: boolean
  id: string | null
  network: Network
  kind: 'one lap' | 'repeating'
  account: string | null
  destination: string | null
  /** The fingerprint of the list of coins and contracts that was looked at. */
  manifest: string | null
  routes: string[]
  /** Where things stood when this was approved: the last line of the books ("new" if there were none) and the account's number. */
  startsFrom: { books: string | null; sequence: string | null }
  limits: Limits
  startsAt: string | null
  expiresAt: string | null
  topUps: false
  borrowing: false
  otherPeoplesMoney: false
}
/** Who may say yes. It is kept apart from the campaign, so that a changed campaign cannot name its own approver. */
export type Trust = { approver: string | null; operator: string | null }
/** A signed yes: from the approver for a set of rules, or from the operator for one exact lap. */
export type Grant = { to: 'campaign' | 'lap'; digest: string; by: string; expiresAt: string; signature: string }

const AMOUNTS = ['principal', 'openExposure', 'dailyTurnover', 'dailyLoss', 'totalLoss', 'feePerLap', 'dailyFees'] as const
const COUNTS = ['lapLossBps', 'lapsAtOnce', 'laps', 'minutesApart', 'evidenceAgeSeconds', 'secondsToLand'] as const
const FIELDS = [
  'enabled',
  'id',
  'network',
  'kind',
  'account',
  'destination',
  'manifest',
  'routes',
  'startsFrom',
  'limits',
  'startsAt',
  'expiresAt',
  'topUps',
  'borrowing',
  'otherPeoplesMoney',
]

const isAddress = (v: unknown) => typeof v === 'string' && StrKey.isValidEd25519PublicKey(v)
const isTime = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(v) && !Number.isNaN(Date.parse(v))
const orNull = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v)

/** Reads the file. A missing field, an unknown one or a strange value is an error, never a guess. */
export function readCampaign(file: unknown): { trust: Trust; campaign: Campaign } {
  const { trust, campaign: c } = object(file, ['trust', 'campaign'], 'the file')
  const t = object(trust, ['approver', 'operator'], 'trust')
  const campaign = object(c, FIELDS, 'the campaign')
  const from = object(campaign.startsFrom, ['books', 'sequence'], 'startsFrom')
  const limits = object(campaign.limits, [...AMOUNTS, ...COUNTS], 'the limits')
  const must = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`the real-money file is not valid: ${what}`)
  }
  for (const who of ['approver', 'operator']) must(orNull(isAddress)(t[who]), `${who} must be a Stellar address or null`)
  must(typeof campaign.enabled === 'boolean', 'enabled must be true or false')
  must(orNull(v => typeof v === 'string' && /^[a-z0-9-]{3,40}$/.test(v))(campaign.id), 'id must be 3 to 40 small letters, digits or dashes')
  must(campaign.network === 'mainnet' || campaign.network === 'testnet', 'unknown network')
  must(campaign.kind === 'one lap' || campaign.kind === 'repeating', 'unknown kind')
  for (const who of ['account', 'destination']) must(orNull(isAddress)(campaign[who]), `${who} must be a Stellar address or null`)
  must(orNull(v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v))(campaign.manifest), 'manifest must be a fingerprint or null')
  must(Array.isArray(campaign.routes) && campaign.routes.every(r => typeof r === 'string'), 'routes must be a list of names')
  must(
    orNull(v => typeof v === 'string' && /^(new|[0-9a-f]{64})$/.test(v))(from.books),
    'startsFrom.books must be a fingerprint, "new" or null',
  )
  must(
    orNull(v => typeof v === 'string' && /^\d{1,19}$/.test(v))(from.sequence),
    'startsFrom.sequence must be a whole number, as text, or null',
  )
  for (const when of ['startsAt', 'expiresAt']) must(orNull(isTime)(campaign[when]), `${when} must be a UTC time or null`)
  for (const never of ['topUps', 'borrowing', 'otherPeoplesMoney']) must(campaign[never] === false, `${never} can only be false`)
  for (const name of AMOUNTS) {
    must(typeof limits[name] === 'string', `${name} must be whole base units, as text`)
    parseAtoms(limits[name] as string)
  }
  for (const name of COUNTS) must(Number.isSafeInteger(limits[name]) && (limits[name] as number) >= 0, `${name} must be a whole number`)
  return { trust: t as Trust, campaign: campaign as unknown as Campaign }
}

function object(value: unknown, fields: readonly string[], what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`the real-money file is not valid: ${what} is missing`)
  const wrong = [...fields.filter(f => !(f in value)), ...Object.keys(value).filter(k => !fields.includes(k))]
  if (wrong.length) throw new Error(`the real-money file is not valid: ${what} has missing or unknown fields: ${wrong.join(', ')}`)
  return value as Record<string, unknown>
}

export const campaignDigest = (c: Campaign) => digest('canary/campaign', c)
/** The exact bytes that a yes is a signature of. */
export const grantBytes = (g: Omit<Grant, 'signature'>) =>
  Buffer.from(digest('canary/grant', { to: g.to, digest: g.digest, by: g.by, expiresAt: g.expiresAt }), 'hex')

/** Is there a yes from this person, for exactly this, that still counts? */
export const granted = (grants: Grant[], to: Grant['to'], what: string, by: string, now: number) =>
  grants.some(g => {
    if (g.to !== to || g.digest !== what || g.by !== by || !isTime(g.expiresAt) || Date.parse(g.expiresAt) <= now) return false
    try {
      return Keypair.fromPublicKey(by).verify(grantBytes(g), Buffer.from(g.signature, 'base64'))
    } catch {
      return false
    }
  })
