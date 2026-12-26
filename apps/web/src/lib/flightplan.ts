import type { JourneyInfo } from '@orbit/sdk'
import type { RouteName } from '../sky/routes.ts'
import { type Progress, isOver, isSent } from './progress.ts'

/** Where the coin should be in the sky for what has really happened so far. */
export type Plan = { route: RouteName; stop: number; names: (string[] | undefined)[] }

const APP_STOP: Record<string, number> = { R02: 1, R03: 2, R04: 3, R05: 4 }
const LEG_STOP: Record<string, number> = { exchange: 1, choose: 2, lend: 3, cross: 4 }
const ORBIT_NAMES = [undefined, ["Stellar's exchange"], ['Soroswap'], ['Blend'], ['Arc'], ['Home']]

export function plan(route: string, p: Progress, trip?: JourneyInfo): Plan {
  if (route === 'R01') {
    const names = [undefined, ['Pool A'], ['Pool C'], ['Our guard']]
    if (p.state === 'COMPLETED' || p.late) return { route: 'lap', stop: 4, names }
    const step = p.steps[p.now]
    // Out: through Pool A once it is sent. Home: wait before Pool C, and go through when it is settled.
    const stop = p.now < 0 ? 0 : p.now === 0 ? (isSent(step) ? 1 : 0.35) : p.now === 1 ? (isOver(step) ? 2.55 : 2) : 3
    return { route: 'lap', stop, names }
  }
  if (route === 'R10') {
    if (p.done) return { route: 'story', stop: 5, names: ORBIT_NAMES }
    const stops = p.steps.map(s => LEG_STOP[s?.leg ?? ''] ?? 0)
    return { route: 'story', stop: Math.max(0, ...stops), names: ORBIT_NAMES }
  }
  const app = APP_STOP[route]
  if (app) {
    const names = ORBIT_NAMES.map((n, i) => (i === app || i === 5 ? n : undefined))
    // The dollar only leaves for the other network when it really leaves.
    const away = route !== 'R05' || p.now > 3 || (p.now === 3 && isSent(p.steps[3]))
    return {
      route: 'story',
      stop: p.state === 'COMPLETED' || (route === 'R05' && p.now >= 8) ? 5 : p.now < 0 ? 0 : away ? app : 0.4,
      names,
    }
  }
  const all = trip?.steps.length ?? 1
  const at = trip?.steps[p.now]?.app
  return {
    route: 'lap',
    stop: p.state === 'COMPLETED' ? 4 : p.now < 0 ? 0 : 1 + Math.min(2, Math.floor((3 * p.now) / all)),
    names: Array(4).fill(at ? [at] : undefined),
  }
}
