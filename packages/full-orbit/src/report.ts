import type { KeyObject } from 'node:crypto'
import type { Part, RunEvent } from '@orbit/db'
import { canonical, sha256 } from '@orbit/domain'
import { type Bundle, sealBundle } from '@orbit/evidence'
import {
  type Health,
  type JourneyReport,
  type LegInfo,
  type OrbitLeg,
  type OrbitReport,
  type OrbitVerdict,
  type Report,
  type RunState,
  FINISHED,
  isOurs,
} from '@orbit/sdk'
import { LEGS, PLACES } from './legs.ts'

type Known = Pick<Part, 'id' | 'name' | 'state' | 'report' | 'bundle'>
const OVER = [...FINISHED, 'as expected', 'not as expected', 'could not finish']
export const isOver = (part: Pick<Part, 'state'>) => OVER.includes(part.state)
const trip = (part: Known | undefined) => part?.report as JourneyReport | null | undefined

/** What a leg brought back for the next one. Null when it carried nothing, or when the dollar did not come back. */
export const leftBy = (part: Known | undefined) => (part && legState(part) === 'completed' ? (trip(part)?.dollar?.left ?? null) : null)

function legState({ state, report }: Known): OrbitLeg['result'] {
  if (state === 'COMPLETED' || state === 'as expected') return report ? 'completed' : 'could not finish'
  // Our own fault is never put down to the app or the pool that the leg was about.
  return report && state !== 'could not finish' && !ourFault(report) ? 'stopped' : 'could not finish'
}
const problemOf = (report: Known['report']) => (report as { problem?: string | null } | null)?.problem ?? null
const ourFault = (report: Known['report']) => isOurs(problemOf(report)) || (report as Report | null)?.stoppedAt?.fault === 'ours'

/** The legs that may set off now. A leg that spends another's money waits until that money is really back. */
export function next(parts: Known[]): LegInfo[] {
  const by = new Map(parts.map(p => [p.name, p]))
  return LEGS.filter(leg => !by.has(leg.id) && leg.after.every(id => BigInt(leftBy(by.get(id)) ?? '0') > 0n))
}

type About = {
  runId: string
  startedAt: string
  endedAt: string
  health: Health | null /** Why nothing more was started, if we stopped early. */
  halted: string | null
}
/** Built from the parts alone, so that anyone who has them can build it again and compare. */
export function buildReport(parts: Known[], o: About): OrbitReport {
  const by = new Map(parts.map(p => [p.name, p]))
  const legs = LEGS.map(leg => describe(leg, by, o.halted))
  const count = (...results: OrbitLeg['result'][]) => legs.filter(l => results.includes(l.result)).length
  const [completed, notStarted] = [count('completed'), count('not started')]
  const trips = legs.filter(l => l.route !== 'plan' && l.route !== 'R01').flatMap(l => trip(by.get(l.id)) ?? [])
  const dollar = follow(legs, by)
  const state: RunState = completed === legs.length ? 'COMPLETED' : notStarted === legs.length ? 'BLOCKED' : 'PARTIAL'
  return {
    schema: 1,
    runId: o.runId,
    state,
    startedAt: o.startedAt,
    endedAt: o.endedAt,
    health: o.health,
    dollar,
    legs,
    counts: { eligible: legs.length, attempted: legs.length - notStarted, completed },
    totals: totals(trips, by.get('lap')?.report as Report | null | undefined),
    pending: parts
      .filter(p => p.state === 'RECOVERY_REQUIRED' && p.report)
      .map(p => `${LEGS.find(l => l.id === p.name)!.name}: we lost sight of a payment. It is looked up again when our worker starts`),
    remaining: [
      ...(dollar
        ? [
            dollar.ended
              ? `${show(dollar.ended)} test USDC is still in ${dollar.account}. Nothing will move it again.`
              : `The dollar did not come back from "${LEGS.find(l => l.id === dollar.stoppedAt)?.name}". That leg's own receipt shows how far it got.`,
          ]
        : []),
      ...legs
        .filter(l => l.child && l.result === 'could not finish' && !by.get(l.id)?.report)
        .map(
          l =>
            `${l.name}: our worker stopped part way. Every payment it had sent was looked up, and whatever it still held stays where it was.`,
        ),
      ...(dollar && dollar.setAside !== '0'
        ? [
            `${show(dollar.setAside)} test USDC was set aside, because test prices turned the dollar into more than one. It was never carried on.`,
          ]
        : []),
      ...trips.flatMap(t => (t.problem ? [`${t.name}: ${t.problem}`] : [])),
    ],
    missing: trips.flatMap(t => t.missing.map(m => `${t.name}. ${m}`)),
    limits: [
      'Test networks and test coins only. None of it has any value.',
      'Only the first four legs carry the same dollar. Every other leg has money of its own, and says so in its own receipt.',
      'Three trials trade on pools made for them. The two from incidents rebuild prices, and do not touch the contracts that were attacked.',
    ],
  }
}

/** Did the one dollar get home? Only a place that stopped it is called a stop. Everything else is our doing, or never happened. */
export function verdictOf({ legs }: Pick<OrbitReport, 'legs'>): OrbitVerdict {
  const leg = legs.find(l => l.carries && l.result !== 'completed')
  if (!leg) return { how: 'home', place: null, why: null }
  const how = ({ stopped: 'stopped', 'not started': 'not sent', 'could not finish': 'our fault' } as const)[
    leg.result as Exclude<OrbitLeg['result'], 'completed'>
  ]
  return { how, place: PLACES[leg.id]!, why: leg.why }
}

function describe(leg: LegInfo, by: Map<string, Known>, halted: string | null): OrbitLeg {
  const part = by.get(leg.id)
  if (!part) {
    const before = leg.after.find(id => leftBy(by.get(id)) === null)
    const name = LEGS.find(l => l.id === before)?.name
    const why = !before
      ? (halted ?? 'it was never started')
      : by.has(before)
        ? `the dollar did not come back from "${name}"`
        : `it comes after "${name}", which never set off`
    return { ...leg, result: 'not started', why, child: null, brought: null, left: null, transactions: 0 }
  }
  const { report } = part
  const result = legState(part)
  const stopped = (report as Report | null)?.stoppedAt
  return {
    ...leg,
    result,
    why:
      result === 'completed'
        ? null
        : (stopped?.reason ??
          problemOf(report) ??
          (result === 'could not finish' ? 'our worker could not finish it' : 'a check did not match')),
    child: { id: part.id, state: part.state, signed: part.bundle ? sha256(part.bundle['manifest.json']!) : null },
    brought: leg.carries ? (trip(part)?.dollar?.arrived ?? null) : null,
    left: leg.carries ? (trip(part)?.dollar?.left ?? null) : null,
    transactions: transactionsIn(leg, report),
  }
}
function transactionsIn(leg: LegInfo, report: Known['report']): number {
  if (!report) return 0
  if (leg.kind === 'trial') return new Set((report.timeline as { hash?: string }[]).flatMap(m => m.hash ?? [])).size
  if (leg.route === 'R01') return (report as unknown as Report).legs.length + ((report as unknown as Report).refusal ? 1 : 0)
  return (report as unknown as JourneyReport).steps.filter(s => s.tx).length
}

/**
 * Follows the one dollar from leg to leg. It has ended only if the last leg that was given it also gave it back. A leg
 * that broke off without a report still had the dollar.
 */
function follow(legs: OrbitLeg[], by: Map<string, Known>): OrbitReport['dollar'] {
  const taken = legs.filter(l => l.carries && l.brought !== null)
  const [first, last] = [taken[0], legs.findLast(l => l.carries && l.child)]
  if (!first || !last) return null
  const carried = taken.map(l => trip(by.get(l.id))!.dollar!)
  return {
    account: carried[0]!.account,
    started: first.brought!,
    ended: last.left,
    stoppedAt: last.left === null ? last.id : null,
    setAside: carried.reduce((sum, d) => sum + BigInt(d.setAside), 0n).toString(),
  }
}

function totals(trips: JourneyReport[], lap: Report | null | undefined): OrbitReport['totals'] {
  const sums = new Map<string, { network: string; coin: string; hashes: Set<string>; sent: bigint; received: bigint }>()
  const add = (network: string, coin: string, hash: string, atoms: bigint) => {
    const key = `${network} ${coin}`
    const row = sums.get(key) ?? sums.set(key, { network, coin, hashes: new Set(), sent: 0n, received: 0n }).get(key)!
    row.hashes.add(hash)
    if (atoms < 0n) row.sent -= atoms
    else row.received += atoms
  }
  for (const { tx } of trips.flatMap(t => t.steps))
    for (const m of tx?.ok ? tx.moves : []) add(tx!.network, m.coin, tx!.hash, BigInt(m.atoms))
  for (const leg of lap?.legs ?? []) {
    const [paid, got] = leg.name === 'out' ? ['ODUSD', 'ODEUR'] : ['ODEUR', 'ODUSD']
    add('testnet', paid!, leg.hash, -BigInt(leg.paid))
    add('testnet', got!, leg.hash, BigInt(leg.received))
  }
  return [...sums.values()]
    .map(({ hashes, sent, received, ...row }) => ({
      ...row,
      decimals: row.network === 'arc-testnet' ? 6 : 7,
      transactions: hashes.size,
      sent: `${sent}`,
      received: `${received}`,
    }))
    .sort((a, b) => (`${a.network} ${a.coin}` < `${b.network} ${b.coin}` ? -1 : 1))
}

const show = (atoms: string) => (Number(atoms) / 1e7).toString()

const HOW = `Run \`pnpm orbit full verify --bundle <this folder>\`.
It checks our signature on this list and on every leg. Then it looks up each leg's transactions on public records, and adds the whole report up again from the legs.
Only test coins were used. They have no value.
`
export function sealOrbit(report: OrbitReport, events: RunEvent[], key: KeyObject): Bundle {
  return sealBundle(
    { runId: report.runId, network: 'testnet' },
    { 'orbit.json': canonical(report), 'events.ndjson': events.map(e => canonical(e)).join('\n'), 'verify.md': HOW },
    key,
  )
}
