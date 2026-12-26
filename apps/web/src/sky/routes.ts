import { TAU, overEarth, overMoon } from './road.ts'

/** Where the camera stands and looks, measured from the dollar: along the road, up from the ground, out to the side. */
type View = [along: number, up: number, side: number, lookAlong: number, lookUp: number, lookSide: number]
/** A white ring that the dollar flies through. `by` is how far it is from the stop. */
export type Gate = { by: number; size?: number /** This is the one that turns red. */; bad?: boolean; below?: boolean }
export type Stop = {
  far: number
  wide: View
  slim: View
  gates?: Gate[] /** Turns the Earth, to choose what is below. */
  spin?: number /** How big the coin is. */
  coin?: number
}
export type Route = {
  stops: Stop[]
  /** How low the dollar sits on the screen. */
  drop: { wide: number; slim: number }
  /** The coin faces the road instead of you, so you can see whether it fits. */
  facesRoad?: boolean
  /** There is room for whole laps round the Earth. */
  round?: boolean
}

const FAR: Pick<Stop, 'wide' | 'slim'> = { wide: [0, 3, 13, 0, -0.12, 0], slim: [0, 1.2, 11, 0, 0, 0] }
const FRONT: Pick<Stop, 'wide' | 'slim'> = { wide: [4.7, 1.7, 5.2, -0.3, -0.05, 0], slim: [3.9, 0.8, 6.2, 0, 0, 0] }
const CHASE: Pick<Stop, 'wide' | 'slim'> = { wide: [-5.4, 2, 3.3, 0.9, 0, 0], slim: [-5, 1.2, 4, 0.2, 0, 0] }
const BEYOND: Pick<Stop, 'wide' | 'slim'> = { wide: [2.6, 1.7, -6, -0.2, -0.05, 0], slim: [2.2, 0.8, -7, 0, 0, 0] }
const drop = { wide: 0.175, slim: 0.2 }

const pools: Stop = {
  far: overEarth(TAU + 1.35),
  wide: [-0.2, 3, 10.8, -0.2, -0.1, 0],
  slim: [-0.25, 1.5, 15, -0.25, 0, 0],
  gates: [
    { by: -2.3, size: 0.85 },
    { by: 1.75, size: 0.85, bad: true },
  ],
}
const night: Stop = { far: overEarth(TAU + 4.65), wide: [2.4, 2.7, 8.2, 0, 0.3, 0], slim: [2, 1.4, 9.4, 0, 0, 0], spin: 2.05, coin: 0.42 }

export const ROUTES = {
  /** The front page. The four apps, the Moon and home are also the stops of a Full Orbit. */
  story: {
    drop,
    stops: [
      { far: overEarth(0.42), ...FAR },
      { far: overEarth(1.2), ...FRONT, gates: [{ by: -1.25 }] },
      { far: overEarth(1.92), ...CHASE, gates: [{ by: 2.1, below: true }] },
      { far: overEarth(2.5), ...BEYOND, gates: [{ by: -1.25 }] },
      { far: overMoon(0.55), wide: [-3.4, 2, 7.2, 0, -0.05, 0], slim: [-3, 1, 7.6, 0, 0, 0], gates: [{ by: -1.25 }] },
      { far: overEarth(TAU - 0.02), wide: [-6.4, 1.5, 2.4, 1.3, 0.05, 0], slim: [-6.2, 1.1, 3.1, 0.5, 0, 0], gates: [{ by: 2.1 }] },
      pools,
      night,
      { far: overEarth(TAU * 2 + 0.42), ...FAR, spin: 2.05 },
    ],
  },
  /** One lap of your own: waiting, out through one pool, home through another, a trade that must be refused, and home. */
  lap: {
    drop,
    stops: [
      { far: overEarth(TAU + 0.42), ...FAR },
      { far: overEarth(TAU + 1.25), ...FRONT, gates: [{ by: -1.25 }] },
      { far: overEarth(TAU + 2.1), ...CHASE, gates: [{ by: 2.1, below: true }] },
      { far: overEarth(TAU + 2.75), ...BEYOND, gates: [{ by: -1.25 }] },
      { far: overEarth(TAU * 2 + 0.42), ...FAR },
    ],
  },
  /** Two pools side by side. Either can break, so on a phone there is room for the dollar in front of the first one too. */
  break: { drop, stops: [{ ...pools, slim: [-0.6, 1.8, 18, -0.6, 0, 0] }], round: true },
  /** The dark side, for what went wrong. */
  night: { drop: { wide: 0.3, slim: 0.32 }, stops: [night] },
  /** Will this much fit? The coin grows with the amount, and the ring is the limit. */
  size: {
    drop: { wide: 0.2, slim: 0.22 },
    facesRoad: true,
    stops: [
      {
        far: overEarth(TAU + 1.35),
        wide: [-3.6, 1.5, 5, 1, 0.1, 0],
        slim: [-4.4, 1.5, 7.4, 0.95, 0, 0],
        gates: [{ by: 2, size: 1.15, bad: true }],
      },
      { far: overEarth(TAU + 1.35) + 3.9, wide: [-6.2, 1.7, 5.6, -1.2, 0.1, 0], slim: [-6.4, 1.6, 8.2, -0.95, 0, 0] },
    ],
  },
  /** Low and quiet, behind pages that are mostly words. */
  calm: { drop: { wide: 0.33, slim: 0.35 }, stops: [{ far: overEarth(0.42), ...FAR }] },
} satisfies Record<string, Route>
export type RouteName = keyof typeof ROUTES
