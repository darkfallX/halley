import type { BadLook, Incident, Mirror, Observation, PaperLap, PaperState } from '@orbit/sdk'
import { ago, clock, coins } from './format.ts'

/** `unsure` is about us: we could not find out. */
export const tone = (s: PaperState) => (s === 'healthy' || s === 'degraded' ? 'yes' : s === 'stale' || s === 'unknown' ? 'unsure' : 'no')

const WORDS: Record<PaperState, string> = {
  healthy: 'Would come home',
  degraded: 'Would come home',
  unsafe_under_policy: 'Would lose too much',
  unavailable: 'Would be refused',
  stale: 'Cannot tell',
  unknown: 'Cannot tell',
}
/** `limit`: this way has been too small for this much for a day. */
export const verdict = ({ state, reason }: Pick<PaperLap, 'state' | 'reason'>, limit: boolean | null = false) =>
  tone(state) !== 'no' ? WORDS[state] : reason === 'too_good' ? 'We would not trust it' : limit ? 'Too small for this size' : WORDS[state]

/** How old our last look is, and whether it told us anything. A new look can still be a blind one. */
export function sight({ latest, current, lastSight }: Mirror, now: number): string {
  if (!latest) return 'No look at the real network yet. The first one takes about a minute.'
  const looked = `Looked ${ago(latest.at, now)}`
  if (latest.stopped && current)
    return `${looked}. Stellar itself has closed no ledger since ${clock(latest.stopped.closedAt)} UTC, so nothing can move there.`
  if (latest.laps.some(l => tone(l.state) !== 'unsure')) return `${looked}${current ? '' : ', which is too old to rely on'}.`
  return `${looked}, and could tell nothing.${lastSight ? ` We last could ${ago(lastSight, now)}.` : ''}`
}

/** What would stop without being an incident, because we have not watched for long enough to say if it is new. */
function untold({ routes }: Mirror): string {
  const [ways, all] = [new Map<string, string[]>(), routes.filter(r => r.limit === null)]
  for (const r of all) ways.set(r.name, [...(ways.get(r.name) ?? []), `$${coins(r.amount)}`])
  const said = [...ways].map(([name, amounts]) => `${amounts.join(' and ')} would not get home by "${name}".`)
  return said.length ? ` ${said.join(' ')} We cannot say yet if that is new.` : ''
}

/** What it means that a list shows no open problem. While we see nothing, that is not good news. */
export function watched(mirror: Mirror, open: number, now: number): string {
  const ways = [...new Set(mirror.routes.map(r => r.route))]
  if (!ways.length || (mirror.latest?.stopped && mirror.current)) return sight(mirror, now)
  const judged = ways.filter(w => mirror.routes.some(r => r.route === w && tone(r.now) !== 'unsure')).length
  const many = `${ways.length} ways we watch`
  const more = untold(mirror)
  const news = !judged
    ? `We cannot see the real network right now, so we cannot say if the ${many} there are fine.`
    : judged < ways.length
      ? `We can judge only ${judged} of the ${many} on the real network right now.`
      : open || more
        ? `We watch ${ways.length} ways on the real network.`
        : `No open problem on the ${many} on the real network.`
  return `${news}${more} ${sight(mirror, now)}`
}

const CODE: Record<string, string> = {
  soroswapRouter: "Soroswap's router",
  soroswapPool: "Soroswap's pool",
  aquariusEurcPool: "Aquarius's pool of USDC and EURC",
  aquariusXlmPool: "Aquarius's pool of USDC and XLM",
  blendPool: "Blend's pool",
  reflector: "Reflector's price contract",
  redstone: "RedStone's price contract",
  redstoneAdapter: "RedStone's price contract",
  chainlink: "Chainlink's price contract",
  USDC: 'USDC',
  EURC: 'EURC',
  XLM: 'XLM',
}
/** What else a look found, said once each: a warning, why we could not tell, changed code, and what went wrong on our side. */
export function notes({ laps, changedCode, archived = [], problems }: Observation): string[] {
  return [
    ...new Set([
      ...changedCode.map(c => `${CODE[c] ?? c} has new code that we have not checked`),
      ...archived.map(c => `part of ${CODE[c] ?? c} is in Stellar's archive. The next trade brings it back, and pays a little for that`),
      ...laps
        .filter(l => l.why && !problems.includes(l.why) && (l.lossBps !== null || tone(l.state) !== 'no'))
        .map(l => `${l.stoppedAt ?? l.name}: ${l.why}`),
      ...problems.map(p => `this look had a problem: ${p}`),
    ]),
  ]
}

const said = (b: Partial<BadLook>) => [b.why, b.stoppedAt && `at ${b.stoppedAt}`].filter(Boolean).join(', ')
/** Why there was an incident, and the look that shows it. What began it comes first. What it was last is added when that is something else. */
export function reasonOf({ network, detail }: Pick<Incident, 'network' | 'detail'>): { text: string; look: string | null } | null {
  const { first, ...last } = detail as Partial<BadLook> & { first?: BadLook | null }
  if (network === 'testnet') return null // its title says it already
  // `null`: it began before we kept that. The newest "no" is proof as well.
  if (!first && last.why) return { text: said(last), look: (first === null && last.observation) || null }
  if (!first) return network === 'mainnet' ? { text: 'We did not keep the reason', look: null } : null
  const same = first.reason === last.reason && first.stoppedAt === last.stoppedAt
  return { text: same ? said(first) : `${said(first)}. Last seen at ${clock(last.at!)} UTC: ${said(last)}`, look: first.observation }
}
