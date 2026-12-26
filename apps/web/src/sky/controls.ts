import type { RouteName } from './routes.ts'

export type Theme = 'dark' | 'light'
/** Everything a page can ask of the sky. The flight reads it on every frame, so pages just write to it. */
export type Controls = {
  route: RouteName
  /** Which stop to fly to. Fractions are places in between. */
  aim: () => number
  /** Names of the rings at each stop, in order. */
  names: (string[] | undefined)[]
  /** The dollar has stopped: the world stops with it and the line opens. */
  stopped: boolean
  /** Which ring of this stop it stops at, counted from 0. In open sky, no ring is to blame. Null is the ring that was made for it. */
  at: number | 'sky' | null
  /** Flies round after round through the rings of this stop, until it is stopped or called home. Only the `break` route can. */
  laps: boolean
  /** The ring is too small for the coin. */
  blocked: boolean
  /** How big the coin is, where 1 is normal. */
  coin: number
  theme: Theme
  /** The words at a stop. A ring's name hides when it has no room below them. */
  words: (stop: number) => Element | null
}
export const calm = (): Omit<Controls, 'theme'> => ({
  route: 'calm',
  aim: () => 0,
  names: [],
  stopped: false,
  at: null,
  laps: false,
  blocked: false,
  coin: 1,
  words: () => null,
})
export const controls: Controls = { ...calm(), theme: 'dark' }

export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (x: number) => x * x * (3 - 2 * x)
