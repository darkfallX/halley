import { CubicBezierCurve3, Vector3 } from 'three'

/**
 * The road the dollar flies: round the Earth, out along a straight line, half a turn round the Moon, and home again.
 * It goes the same way round both, so it never turns back on itself. Everything lies in one flat plane.
 */
export const EARTH = 10
export const ORBIT = 11.15
export const MOON = 6
export const TAU = Math.PI * 2
const LOW = 6.95
/** Where the road leaves the Earth, as an angle. */
const LEAVE = 2.75
const FIRST = -1.4
const LAST = TAU * 2 + 1.6

export const onRing = (angle: number, radius: number) => new Vector3(Math.sin(angle) * radius, Math.cos(angle) * radius, 0)
const ahead = new Vector3(Math.cos(LEAVE), -Math.sin(LEAVE), 0)
const behind = ahead.clone().negate()
export const MOON_AT = ahead
  .clone()
  .multiplyScalar(64)
  .addScaledVector(onRing(LEAVE, 1), ORBIT - LOW)

const points: { at: Vector3; far: number }[] = []
let length = 0
const add = (at: Vector3) => {
  const last = points.at(-1)
  if (last) length += at.distanceTo(last.at)
  points.push({ at, far: length })
}
const bend = (centre: Vector3, radius: number, from: number, to: number, steps: number) => {
  for (let i = 0; i <= steps; i++) add(onRing(from + ((to - from) * i) / steps, radius).add(centre))
}
const cross = (from: Vector3, to: Vector3, way: Vector3, steps: number) => {
  const pull = from.distanceTo(to) * 0.33
  const curve = new CubicBezierCurve3(from, from.clone().addScaledVector(way, pull), to.clone().addScaledVector(way, -pull), to)
  for (let i = 1; i < steps; i++) add(curve.getPoint(i / steps))
}

const centre = new Vector3()
bend(centre, ORBIT, FIRST, LEAVE, 300)
/** How far along the road the trip to the Moon starts, and where it is back. */
export const leaves = length
cross(onRing(LEAVE, ORBIT), onRing(LEAVE, LOW).add(MOON_AT), ahead, 160)
bend(MOON_AT, LOW, LEAVE, LEAVE + Math.PI, 220)
const atMoon = length - Math.PI * LOW
cross(onRing(LEAVE + Math.PI, LOW).add(MOON_AT), onRing(LEAVE + Math.PI, ORBIT), behind, 160)
bend(centre, ORBIT, LEAVE + Math.PI, LAST, 700)
export const returns = length - (LAST - LEAVE - Math.PI) * ORBIT

/** How far along the road a place over the Earth is. Angles past `LEAVE` are on the way home, so they start at a full turn. */
export const overEarth = (angle: number) => (angle <= LEAVE ? (angle - FIRST) * ORBIT : returns + (angle - LEAVE - Math.PI) * ORBIT)
/** The same for a place over the Moon, counted from where the road first meets it. */
export const overMoon = (angle: number) => atMoon + angle * LOW

/** Puts the point `far` along the road into `at`, and the way it points into `way`. */
export function road(far: number, at: Vector3, way?: Vector3) {
  const f = Math.min(length - 0.01, Math.max(0.01, far))
  let [low, high] = [0, points.length - 1]
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (points[middle]!.far < f) low = middle
    else high = middle
  }
  const [a, b] = [points[low]!, points[high]!]
  at.lerpVectors(a.at, b.at, (f - a.far) / (b.far - a.far || 1))
  way?.subVectors(b.at, a.at).normalize()
  return at
}
