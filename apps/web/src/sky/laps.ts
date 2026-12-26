import { clamp, ease, mix } from './controls.ts'
import { ORBIT, TAU } from './road.ts'
import type { Route } from './routes.ts'

/** Once round the Earth, along the road. */
export const ROUND = TAU * ORBIT
/** A lap is counted from here, far behind the stop. Nobody sees the place, and the road does not go back much further. */
const FROM = -19
/** How far in front of a break the dollar stands still. */
export const SHORT_OF = 0.72
/** Between two rings, so that it cannot look like the fault of either. */
const OPEN_SKY = 0.45

const FASTEST = 48
/** So many seconds the dollar takes past the rings, and past what else the visitor sees. */
const IN_VIEW = 2.8
/** How gently it slows down: this share of the way that is left, every second. */
const SOFT = 1.35

const forward = (way: number) => ((way % ROUND) + ROUND) % ROUND
/** Where the road breaks: at which stop, how far from it, and at which of its rings. In open sky there is no ring to blame. */
export type Break = { stop: number; by: number; ring: number | null }
/** A page names a ring of the stop it is at. If it names none, it is the one that was made for it. */
export function breakAt({ stops }: Route, here: number, at: number | 'sky' | null): Break | null {
  if (at === 'sky') return { stop: here, by: OPEN_SKY, ring: null }
  const stop = at === null ? stops.findIndex(s => s.gates?.some(g => g.bad)) : here
  const gates = stops[stop]?.gates ?? []
  const ring = at ?? gates.findIndex(g => g.bad)
  return gates[ring] ? { stop, by: gates[ring].by, ring } : null
}
/** Only the ring at the break turns red: when the dollar stops and is close, or when it does not fit through. */
export const isRed = (
  ring: { stop: number; nth: number },
  broken: Break | null,
  is: { stopped: boolean; close: boolean; blocked: boolean },
) => ring.stop === broken?.stop && ring.nth === broken.ring && ((is.stopped && is.close) || is.blocked)

/**
 * Flies one round after the other through the rings of a stop, for as long as the page wants. `by` is how far from the stop the
 * dollar is. It never turns back: to stop at a place it has just passed, it goes round once more.
 */
export function makeLaps() {
  let [by, pace, left, goal] = [0, 0, 0 as number | null, 0 as number | null]
  return {
    get by() {
      return by
    },
    /** How far it still has to go. Null means that it is not going to stop. */
    get left() {
      return left
    },
    reset(to = 0) {
      ;[by, pace, left, goal] = [to, 0, 0, to]
    },
    /** `to` is where to stop, or null for one more lap. `half` is how much of the road is in view on either side. */
    step(dt: number, to: number | null, half: number) {
      if (to !== goal) {
        goal = to
        left = to === null ? null : forward(to - by)
        if (left !== null && left * SOFT < pace * 0.8) left += ROUND
      }
      // Unhurried where somebody can see it, and quick behind the Earth.
      const hidden = ease(clamp((Math.abs(by) - half - 0.8) / 6))
      // Somebody waits to see it arrive, so a last round takes less time.
      const cruise = mix(((left ?? 0) > 12 ? 3 : 2) * (half / IN_VIEW), FASTEST, hidden)
      pace = cruise < pace ? cruise : mix(pace, cruise, 1 - Math.exp(-dt * 4))
      if (left !== null) pace = Math.min(pace, left * SOFT)
      const way = pace * dt
      by = forward(by + way - FROM) + FROM
      if (left === null || goal === null) return
      left -= way
      if (left < 0.002) [by, pace, left] = [goal, 0, 0]
    },
  }
}
