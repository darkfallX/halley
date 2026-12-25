import type { PGlite } from '@electric-sql/pglite'
import { FACTS, type Facts, type Outcome, type RunFacts } from './facts.ts'

/** `n` is how many were measured. Null when there were none. */
export type Times = { n: number; p50: number; p95: number; worst: number } | null
export type OperationsReport = {
  from: string
  to: string
  hours: number
  laps: {
    everyMinutes: number | null
    /** Time slots that have passed, whether or not a lap was started in them. */
    due: number
    /** Of those, the slots in which a lap got home. */
    dueAndHome: number
    started: number
    home: number
    /** The route itself said no. */
    stopped: number
    ourFault: number
    travelling: number
    /** Slots in which no lap began, because nothing of ours was running. */
    skipped: { from: string; to: string; laps: number }[]
    /** Every lap that did not get home. None is left out. */
    failures: { id: string; at: string; whose: 'route' | 'ours'; why: string }[]
    seconds: Times
  }
  /** From sending a transaction to a definite answer, in seconds. Every route is in here. */
  settling: Times
  /** In units of 0.0000001 XLM (fees) and 0.0000001 test dollars (lost on the way). Public laps only. */
  cost: { laps: number; feesTotal: string; feesPerLap: string | null; lostTotal: string; lostPerLap: string | null }
  /** `refused` are the ones that a trip sent to be turned down by Stellar, and that were. They cost a fee and move nothing. */
  transactions: {
    sent: number
    landed: number
    refused: number
    failed: number
    expired: number
    waiting: number
    oldestWaitingSeconds: number | null
  }
  /** Runs of every kind that a stopped worker left part way, and how they were closed. */
  recovered: { id: string; route: string; at: string; closedAs: string }[]
  crossings: { began: number; arrived: number; onTheWay: number; oldestOnTheWaySeconds: number | null }
  watcher: { looks: number; withProblems: number; longestGapSeconds: number | null }
  /** `noticedAfter` is the time from the end of the lap that stopped to the alert. */
  alerts: { key: string; title: string; started: string; ended: string | null; noticedAfter: number | null }[]
}

const LAP = 'public-lap'

export function times(values: number[]): Times {
  if (!values.length) return null
  const sorted = values.toSorted((a, b) => a - b)
  const at = (share: number) => sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)]!
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), worst: sorted.at(-1)! }
}
const iso = (ms: number) => new Date(ms).toISOString()

/** How the whole thing has been running, straight from its own records. Failures are counted, never dropped. */
export async function operations(db: PGlite, from: Date, everyMinutes: number | null, to = new Date()): Promise<OperationsReport> {
  const rows = async <T>(sql: string, ...more: unknown[]) => (await db.query<T>(sql, [from, to, ...more])).rows
  // A run lasts minutes, unless our worker stopped during it. Those are not packed, so their own events tell.
  const runs = await rows<RunFacts>(
    `select id, actor, route, state, created_at, ${FACTS} facts from runs r where created_at < $2 and (
       created_at >= $1::timestamptz - interval '1 day'
       or facts is null and exists (select from events e where e.run_id = r.id and e.created_at >= $1)
     ) order by created_at`,
  )
  const inside = (at: number) => at >= from.getTime() && at < to.getTime()
  const laps = runs.filter(r => r.actor === LAP && inside(r.created_at.getTime()))
  const home = laps.filter(l => l.state === 'COMPLETED')
  const travelling = laps.filter(l => ['REQUESTED', 'VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING'].includes(l.state))
  const failures = laps
    .filter(l => !home.includes(l) && !travelling.includes(l))
    .map(l => ({
      id: l.id,
      at: l.created_at.toISOString(),
      whose: l.facts.fault === 'route' ? ('route' as const) : ('ours' as const),
      why: l.facts.why ?? 'no reason was saved',
    }))

  // Only slots that lie wholly inside the window count, so a window that starts mid-slot blames nobody.
  const slot = (everyMinutes ?? 0) * 60_000
  const skipped: OperationsReport['laps']['skipped'] = []
  let [due, dueAndHome] = [0, 0]
  if (slot) {
    const slotsOf = (some: RunFacts[]) => new Set(some.map(l => Math.floor(l.created_at.getTime() / slot)))
    const [seen, reached] = [slotsOf(laps), slotsOf(home)]
    for (let n = Math.ceil(from.getTime() / slot); (n + 1) * slot <= to.getTime(); n++) {
      due++
      if (reached.has(n)) dueAndHome++
      if (seen.has(n)) continue
      const last = skipped.at(-1)
      if (last?.to === iso(n * slot)) Object.assign(last, { to: iso((n + 1) * slot), laps: last.laps + 1 })
      else skipped.push({ from: iso(n * slot), to: iso((n + 1) * slot), laps: 1 })
    }
  }

  const sent = runs.flatMap(r => r.facts.sent).filter(([at]) => inside(at * 1_000))
  const ended = (how: Outcome) => sent.filter(([, , outcome]) => outcome === how)
  const waiting = ended('pending').map(([at]) => to.getTime() / 1_000 - at)
  const recovered = runs.filter(r => r.facts.dropped && inside(Date.parse(r.facts.dropped)))

  const [crossed] = await rows<{ n: number; arrived: number; oldest: number | null }>(
    `select count(*)::int n, count(*) filter (where state = 'arrived')::int arrived, max(extract(epoch from $2::timestamptz - created_at)) filter (where state <> 'arrived')::float8 oldest
     from crossings where created_at >= $1 and created_at < $2`,
  )
  const [watched] = await rows<{ n: number; bad: number; gap: number | null }>(
    `select count(*)::int n, count(*) filter (where jsonb_array_length(coalesce(body->'problems', '[]')) > 0)::int bad, max(gap)::float8 gap
     from (select body, extract(epoch from observed_at - lag(observed_at) over (order by observed_at)) gap from observations where observed_at >= $1 and observed_at < $2) looks`,
  )
  const alerts = await rows<{ key: string; title: string; opened_at: Date; closed_at: Date | null; after: number | null }>(
    `select key, title, opened_at, closed_at, extract(epoch from opened_at - (select max(created_at) from events where run_id = detail->>'run' and created_at <= opened_at))::float8 "after"
     from alerts where opened_at >= $1 and opened_at < $2 order by opened_at`,
  )

  // A lap that never got as far as a report has no known cost, so it is not averaged in.
  const costed = laps.filter(l => l.facts.fees !== null)
  const sum = (pick: (l: Facts) => string | null) => costed.reduce((total, l) => total + BigInt(pick(l.facts) ?? 0), 0n)
  const [fees, lost] = [sum(l => l.fees), -sum(l => l.delta)]
  const each = (total: bigint) => (costed.length ? (total / BigInt(costed.length)).toString() : null)
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    hours: (to.getTime() - from.getTime()) / 3_600_000,
    laps: {
      everyMinutes,
      due,
      dueAndHome,
      started: laps.length,
      home: home.length,
      stopped: failures.filter(f => f.whose === 'route').length,
      ourFault: failures.filter(f => f.whose === 'ours').length,
      travelling: travelling.length,
      skipped,
      failures,
      seconds: times(home.map(l => l.facts.seconds!)),
    },
    settling: times(sent.flatMap(([, seconds]) => seconds ?? [])),
    cost: { laps: costed.length, feesTotal: fees.toString(), feesPerLap: each(fees), lostTotal: lost.toString(), lostPerLap: each(lost) },
    transactions: {
      sent: sent.filter(([, , outcome]) => outcome).length,
      landed: ended('success').length,
      refused: ended('refused').length,
      failed: ended('failed').length,
      expired: ended('expired').length,
      waiting: waiting.length,
      oldestWaitingSeconds: waiting.length ? Math.max(...waiting) : null,
    },
    recovered: recovered
      .map(r => ({ id: r.id, route: r.route, at: r.facts.dropped!, closedAs: r.state }))
      .toSorted((a, b) => (a.id < b.id ? -1 : 1)),
    crossings: {
      began: crossed!.n,
      arrived: crossed!.arrived,
      onTheWay: crossed!.n - crossed!.arrived,
      oldestOnTheWaySeconds: crossed!.oldest,
    },
    watcher: { looks: watched!.n, withProblems: watched!.bad, longestGapSeconds: watched!.gap },
    alerts: alerts.map(a => ({
      key: a.key,
      title: a.title,
      started: a.opened_at.toISOString(),
      ended: a.closed_at?.toISOString() ?? null,
      noticedAfter: a.after,
    })),
  }
}
