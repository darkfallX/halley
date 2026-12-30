import { randomUUID } from 'node:crypto'
import { type RunRow, type Store, times } from '@orbit/db'
import { LEGS, PLACES, verdictOf } from '@orbit/full-orbit'
import type { Operations, OrbitNews, OrbitReport, Signal } from '@orbit/sdk'

/** Full Orbits that fly by themselves, with nobody asking. */
export const PUBLIC_ORBIT = 'public-orbit'
/** As many as fly in a day. */
export const RECENT = 24
const MINUTE = 60_000
/** It sets off half way between two laps, so that they do not crowd each other. */
const AFTER_THE_LAP = 2.5 * MINUTE
/** A copy that starts later than this in a slot waits for the next one, so that whoever started it comes first. */
const NOT_LATER_THAN = 5 * MINUTE

/** The time slot that `now` is in. Each has room for one orbit. */
export function slotAt(now: number, everyMinutes: number) {
  const length = everyMinutes * MINUTE
  const n = Math.floor((now - AFTER_THE_LAP) / length)
  const began = n * length + AFTER_THE_LAP
  return { n, began, next: began + length, inTime: now - began < NOT_LATER_THAN }
}

/** Sends one off, at most once in each slot, however many workers ask. */
export async function scheduleOrbit(store: Store, everyMinutes: number, now = Date.now()): Promise<boolean> {
  const { n, inTime } = slotAt(now, everyMinutes)
  if (!inTime || (await store.held('R01'))) return false
  const { created } = await store.createRun(randomUUID(), {
    network: 'testnet',
    actor: PUBLIC_ORBIT,
    idempotencyKey: `every-${everyMinutes}-${n}`,
    route: 'R10',
    params: {},
    steps: LEGS.map(l => l.id),
  })
  return created
}

const reportOf = (run: RunRow) => run.report as OrbitReport | null

export function newsOf(run: RunRow): OrbitNews {
  const report = reportOf(run)
  const dropped = ['FAILED', 'RECOVERY_REQUIRED'].includes(run.state)
  const { how, place, why } = report
    ? verdictOf(report)
    : ({ how: dropped ? 'our fault' : 'flying', place: null, why: dropped ? 'our worker could not finish it' : null } as const)
  return {
    id: run.id,
    at: run.created_at.toISOString(),
    how,
    place,
    why,
    seconds: report && (Date.parse(report.endedAt) - Date.parse(report.startedAt)) / 1_000,
    started: report?.dollar?.started ?? null,
    ended: report?.dollar?.ended ?? null,
    parts: report && { completed: report.counts.completed, all: report.counts.eligible },
  }
}

/**
 * What the newest orbit that could tell said about each real app. One that ended because of us says nothing about any app,
 * and old news is no news.
 */
export function orbitSignals(newestFirst: readonly RunRow[], o: { everyMinutes: number | null; upSeconds: number }): Signal[] {
  if (!o.everyMinutes) return []
  const patience = 2.5 * o.everyMinutes * MINUTE
  const recent = newestFirst.filter(run => Date.now() - run.created_at.getTime() < patience)
  const told = (run: RunRow) => ['home', 'stopped'].includes(newsOf(run).how)
  const quiet = !recent.some(told)
  return [
    {
      key: 'halley/orbits',
      network: 'halley',
      place: 'Our own Full Orbits',
      size: null,
      severity: 'lost sight',
      good: quiet ? (o.upSeconds * 1_000 > patience ? false : null) : true,
      title: quiet
        ? 'We have had no result from a Full Orbit for too long. This says nothing about the apps'
        : 'Full Orbits are giving results',
      detail: { lastResult: newestFirst.find(told)?.created_at.toISOString() ?? null, expectedEveryMinutes: o.everyMinutes },
    },
    ...Object.entries(PLACES).flatMap(([id, place]): Signal[] => {
      const carries = LEGS.find(l => l.id === id)!.carries
      for (const run of recent) {
        const leg = reportOf(run)?.legs.find(l => l.id === id)
        if (leg?.result !== 'completed' && leg?.result !== 'stopped') continue
        const good = leg.result === 'completed'
        const title = good
          ? `A test dollar gets through ${place}`
          : `${carries ? 'The dollar' : 'A trip beside the dollar'} stopped at ${place}: ${leg.why}`
        const detail = { run: leg.child?.id ?? null, orbit: run.id, leg: id }
        return [
          { key: `testnet/R10/${id}`, network: 'testnet', place, size: carries ? '1' : null, severity: 'stopped', good, title, detail },
        ]
      }
      return []
    }),
  ]
}

/** How the orbits of a time went. Only slots that lie wholly inside it count as due, as with the laps. */
export function orbitStatistics(runs: RunRow[], from: number, to: number, everyMinutes: number | null): Operations['orbits'] {
  const all = runs.map(newsOf)
  const count = (how: OrbitNews['how']) => all.filter(o => o.how === how).length
  let [due, dueAndHome] = [0, 0]
  if (everyMinutes) {
    const home = new Set(all.filter(o => o.how === 'home').map(o => slotAt(Date.parse(o.at), everyMinutes).n))
    const first = slotAt(from, everyMinutes)
    for (
      let slot = first.began < from ? slotAt(first.next, everyMinutes) : first;
      slot.next <= to;
      slot = slotAt(slot.next, everyMinutes)
    ) {
      due++
      if (home.has(slot.n)) dueAndHome++
    }
  }
  return {
    everyMinutes,
    due,
    dueAndHome,
    started: all.length,
    home: count('home'),
    stopped: count('stopped'),
    ourFault: count('our fault'),
    notSent: count('not sent'),
    travelling: count('flying'),
    failures: all.flatMap(({ id, at, how, place, why }) =>
      how === 'home' || how === 'flying' ? [] : { id, at, how, place, why: why ?? 'no reason was saved' },
    ),
    seconds: times(all.filter(o => o.how === 'home').map(o => o.seconds!)),
    apps: Object.entries(PLACES).map(([id, place]) => {
      const results = runs.map(run => reportOf(run)?.legs.find(l => l.id === id)?.result)
      const ended = (how: string) => results.filter(r => r === how).length
      return { place, worked: ended('completed'), stopped: ended('stopped'), dropped: ended('could not finish') }
    }),
  }
}
