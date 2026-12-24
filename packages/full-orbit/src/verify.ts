import { canonical, sha256 } from '@orbit/domain'
import { type Bundle, verifyBundle } from '@orbit/evidence'
import type { LegInfo, OrbitReport } from '@orbit/sdk'
import { buildReport } from './report.ts'
import { LEGS } from './legs.ts'

/** Only the facts. We may word a sentence differently one day, and an old receipt must still check out. */
const facts = (r: OrbitReport) => ({
  state: r.state,
  dollar: r.dollar,
  counts: r.counts,
  totals: r.totals,
  pending: r.pending.length,
  legs: r.legs.map(({ id, route, result, child, brought, left, transactions }) => ({
    id,
    route,
    result,
    child,
    brought,
    left,
    transactions,
  })),
})
export type Row = { what: string; verdict: string }
/** Checks one leg against public records. It is passed in, because each kind of leg has its own checker. */
export type CheckLeg = (leg: LegInfo, files: Bundle) => Promise<Row[]>

/** `files` holds the orbit's own files, and each leg's files in a folder of its own. Never asks our server. */
export async function verifyOrbit(files: Bundle, evidenceKey: string, check: CheckLeg): Promise<Row[]> {
  const own = Object.fromEntries(Object.entries(files).filter(([name]) => !name.includes('/')))
  const rows: Row[] = Object.entries(verifyBundle(own, evidenceKey)).map(([what, verdict]) => ({ what, verdict }))
  if (rows.some(r => r.verdict !== 'verified')) return rows
  const report = JSON.parse(own['orbit.json']!) as OrbitReport

  const parts: Parameters<typeof buildReport>[0] = []
  for (const leg of report.legs) {
    if (!leg.child) continue
    const inside = Object.fromEntries(
      Object.entries(files).flatMap(([name, text]) => (name.startsWith(`${leg.id}/`) ? [[name.slice(leg.id.length + 1), text]] : [])),
    )
    if (!leg.child.signed) {
      // It never made a receipt, so there is nothing of its own to check.
      rows.push({
        what: `${leg.id}: has no receipt, and is not counted as completed`,
        verdict: leg.result === 'could not finish' ? 'verified' : 'mismatch',
      })
      parts.push({ id: leg.child.id, name: leg.id, state: leg.child.state, report: null, bundle: null })
      continue
    }
    const manifest = inside['manifest.json']
    rows.push({
      what: `${leg.id}: is the receipt that this orbit names`,
      verdict: !manifest ? 'missing' : sha256(manifest) === leg.child.signed ? 'verified' : 'mismatch',
    })
    if (!manifest) continue
    const known = LEGS.find(l => l.id === leg.id)
    for (const row of known ? await check(known, inside) : []) rows.push({ what: `${leg.id}: ${row.what}`, verdict: row.verdict })
    const said = JSON.parse(inside['journey.json'] ?? inside['experiment.json'] ?? inside['report.json'] ?? 'null') as {
      state: string
    } | null
    parts.push({ id: leg.child.id, name: leg.id, state: said?.state ?? leg.child.state, report: said, bundle: inside })
  }

  // The dollar must be the same one all the way: same account, and each leg brings exactly what the last one left.
  const carried = report.legs.filter(l => l.carries && l.brought !== null)
  const accounts = new Set(
    carried.map(l => (parts.find(p => p.name === l.id)?.report as { dollar?: { account: string } } | null)?.dollar?.account),
  )
  if (carried.length)
    rows.push({
      what: `one account held the dollar through ${carried.length} legs`,
      verdict: accounts.size === 1 ? 'verified' : 'mismatch',
    })
  for (const [i, leg] of carried.entries())
    if (i)
      rows.push({
        what: `"${leg.id}" set off with exactly what "${carried[i - 1]!.id}" brought back`,
        verdict: leg.brought === carried[i - 1]!.left ? 'verified' : 'mismatch',
      })

  const halted =
    report.legs.find(l => l.result === 'not started' && l.after.every(id => report.legs.find(x => x.id === id)?.left))?.why ?? null
  const again = buildReport(parts, {
    runId: report.runId,
    startedAt: report.startedAt,
    endedAt: report.endedAt,
    health: report.health,
    halted,
  })
  for (const field of ['state', 'dollar', 'legs', 'counts', 'totals', 'pending'] as const) {
    rows.push({
      what: `added up again from the legs: ${field}`,
      verdict: canonical(facts(again)[field]) === canonical(facts(report)[field]) ? 'verified' : 'mismatch',
    })
  }
  return rows
}
