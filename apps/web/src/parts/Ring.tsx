import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { isCalm } from '../lib/motion.ts'
import { GLIDE, crackAt, dashes, wayTo, whenAt } from '../lib/ring.ts'

type Shown = { passed: number; broken: number | null; whole: boolean }
const WHOLE: Shown = { passed: 0, broken: null, whole: true }
const OPEN: Shown = { passed: 0, broken: null, whole: false }
/** A dollar that is home stays in orbit, slowly. The style sheet has the same time for the page before the program. */
const ORBIT_MS = 24_000
/** One round takes this long while nobody knows where it will end. */
const ROUND_MS = 5_000

function angleOf(e: Element) {
  const { a, b } = new DOMMatrix(getComputedStyle(e).transform)
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360
}
/** Where the dot was last seen, so that the ring of the next page goes on from there. */
let lastSeen = 0
export function goOnFrom(dot: Element | null) {
  if (dot) lastSeen = angleOf(dot)
}

/**
 * The ring is the answer. Whole means home, and the dollar stays in orbit. Broken means stopped, there. `at` is how many parts the dot
 * has behind it, `round` while it goes round and round, or `lost` when it stopped and nobody can say where. The words stand inside.
 */
export function Ring({
  parts = 5,
  at = 0,
  broken = null,
  lit = null,
  either = false,
  children,
}: {
  parts?: number
  at?: number | 'round' | 'lost'
  broken?: number | null
  /** A part that the visitor is choosing. */
  lit?: number | null
  /** The dot may also go back, because this is a story and not a trip. */
  either?: boolean
  children?: ReactNode
}) {
  const dot = useRef<HTMLDivElement>(null)
  const home = broken === null && (at === 0 || at === parts)
  const [shown, setShown] = useState<Shown>(home ? WHOLE : OPEN)
  const [still, setStill] = useState(false)
  const here = useRef(false)
  useLayoutEffect(() => {
    const e = dot.current!
    const now = here.current ? angleOf(e) : lastSeen
    const isWhole = !here.current || shown.whole
    here.current = true
    const calm = isCalm()
    const timers: ReturnType<typeof setTimeout>[] = []
    let going: Animation | null = null
    const rest = (degrees: number) => (e.style.transform = `rotate(${degrees % 360}deg)`)
    const turn = (from: number, duration: number) => {
      rest(from)
      going = e.animate({ transform: [`rotate(${from}deg)`, `rotate(${from + 360}deg)`] }, { duration, iterations: Infinity })
    }
    const fly = () => {
      const to = broken !== null ? crackAt(broken, parts) : ((at as number) * 360) / parts
      const { degrees, passes } = wayTo(now, to, parts, either)
      const arrive = () => {
        rest(to)
        going?.cancel()
        going = null
        setShown(broken !== null ? { passed: broken, broken, whole: false } : home ? WHOLE : { ...OPEN, passed: Math.floor(at as number) })
        setStill(broken !== null)
        if (home && !calm) turn(to, ORBIT_MS)
      }
      if (calm || Math.abs(degrees) < 0.5) return arrive()
      const duration = 700 + Math.abs(degrees) * 5.5
      setShown({ ...OPEN, passed: Math.floor(((degrees < 0 ? now + degrees : now) * parts) / 360) })
      for (const { part, after } of passes) timers.push(setTimeout(() => setShown({ ...OPEN, passed: part + 1 }), duration * whenAt(after)))
      going = e.animate({ transform: [`rotate(${now}deg)`, `rotate(${now + degrees}deg)`] }, { duration, easing: GLIDE, fill: 'forwards' })
      going.onfinish = arrive
    }
    setStill(at === 'lost')
    if (at === 'lost' || at === 'round') {
      setShown(OPEN)
      if (calm || at === 'lost') rest(now)
      else turn(now, ROUND_MS)
    } else if (home && isWhole) {
      setShown(WHOLE)
      if (calm) rest(0)
      else turn(now, ORBIT_MS)
    } else fly()
    return () => {
      timers.forEach(clearTimeout)
      lastSeen = angleOf(e)
      rest(lastSeen)
      if (going) going.onfinish = null
      going?.cancel()
    }
  }, [at, broken, parts])
  const look = (nth: number) => {
    if (shown.broken === nth) return 'red'
    return (lit === null ? shown.whole || nth < shown.passed : lit === nth) ? 'on' : undefined
  }
  return (
    <div className={still ? 'ring still' : 'ring'}>
      <svg viewBox="0 0 400 400" aria-hidden="true">
        {Array.from({ length: parts }, (_, nth) => {
          const { dash, offset } = dashes(nth, parts, shown.broken === nth)
          return (
            <circle
              key={nth}
              className={look(nth)}
              cx="200"
              cy="200"
              r="190"
              pathLength="360"
              strokeDasharray={dash}
              strokeDashoffset={offset}
            />
          )
        })}
      </svg>
      <div className="orbit" aria-hidden="true">
        <div className="turn" ref={dot}>
          <i />
        </div>
      </div>
      <div className="say">{children}</div>
    </div>
  )
}
