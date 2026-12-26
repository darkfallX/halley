import { type JourneyInfo, type Run, isOurs, whereAndWhy } from '@orbit/sdk'
import { type Progress, isOver, isSent } from './progress.ts'
import { partOf } from './ring.ts'

/** How a trip stands on the ring: how many parts it has, how many are behind it, and which one stopped it. */
export type Way = { parts: number; at: number | 'lost'; broken: number | null }

const LEGS = ['exchange', 'choose', 'lend', 'cross']

/** Where a dollar is on the ring, for what has really happened so far. In the middle of a part, it is there right now. */
export function way(route: string, p: Progress, trip?: JourneyInfo): Way {
  const whole = p.state === 'COMPLETED' || !!p.late
  const [step, broken] = [p.steps[p.now], null]
  if (route === 'R01') {
    // The prices come first. Then Pool A is a trade out, Pool C is the trade home, and the euro is what it carries in between.
    const parts = 5
    if (whole || p.now > 1) return { parts, at: parts, broken }
    if (p.now < 0) return { parts, at: 0, broken }
    if (p.now === 0) return { parts, at: isOver(step) ? 2.5 : isSent(step) ? 1.5 : 0.5, broken }
    return { parts, at: isOver(step) ? parts : isSent(step) ? 3.5 : 2.5, broken }
  }
  if (route === 'R10') {
    const parts = LEGS.length
    if (whole) return { parts, at: parts, broken }
    const [now] = p.steps.filter(s => s && LEGS.includes(s.leg ?? '')).slice(-1)
    return { parts, at: now ? LEGS.indexOf(now.leg!) + (isOver(now) ? 1 : 0.5) : 0, broken }
  }
  const parts = Math.max(1, trip?.steps.length ?? 1)
  return { parts, at: whole ? parts : p.now < 0 ? 0 : Math.min(parts, p.now + (isOver(step) ? 1 : 0.5)), broken }
}

/** The same once it is over. A part breaks only when something out there stopped the dollar, never for a fault of our own. */
export function wayEnded(run: Run, p: Progress, trip?: JourneyInfo): Way {
  const flown = way(run.route, p, trip)
  if (run.cancelled) return { ...flown, at: 0 }
  if (flown.at === flown.parts && (p.state === 'COMPLETED' || p.late)) return flown
  const lost: Way = { ...flown, at: 'lost' }
  const stop = run.report?.stoppedAt
  const broken =
    stop?.fault === 'route'
      ? partOf(whereAndWhy(stop).place)
      : run.orbit
        ? LEGS.findIndex(id => run.orbit!.legs.some(l => l.id === id && l.result === 'stopped' && !isOurs(l.why)))
        : run.journey && !isOurs(run.journey.problem)
          ? run.journey.steps.findIndex(s => s.result === 'failed')
          : null
  return broken === null || broken < 0 || broken >= flown.parts ? lost : { ...flown, at: broken, broken }
}
