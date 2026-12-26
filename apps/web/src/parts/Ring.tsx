import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { crackAt, dashes, wayTo } from '../lib/ring.ts'

type Shown = { passed: number; broken: number | null; whole: boolean }
const WHOLE: Shown = { passed: 0, broken: null, whole: true }
const OPEN: Shown = { passed: 0, broken: null, whole: false }
/** One round takes this long while nobody knows where it will end. */
const ROUND_MS = 7_000

function angleOf(e: Element) {
  const { a, b } = new DOMMatrix(getComputedStyle(e).transform)
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360
}

/**
 * The ring is the answer. Whole means home. Broken means stopped, there. `at` is how many parts the dot has behind it, `round`
 * while it goes round and round, or `lost` when it stopped and nobody can say where. The words stand inside.
 */
export function Ring({
  parts = 5,
  at = 0,
  broken = null,
  lit = null,
  children,
}: {
  parts?: number
  at?: number | 'round' | 'lost'
  broken?: number | null
  /** A part that the visitor is choosing. */
  lit?: number | null
  children?: ReactNode
}) {
  const arm = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<Shown>(at === 0 || at === parts ? WHOLE : OPEN)
  useLayoutEffect(() => {
    const e = arm.current!
    const now = angleOf(e)
    const rest = (degrees: number) => (e.style.transform = `rotate(${degrees % 360}deg)`)
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (at === 'lost') return setShown(OPEN)
    if (at === 'round') {
      setShown(OPEN)
      if (calm) return
      const turning = e.animate(
        { transform: [`rotate(${now}deg)`, `rotate(${now + 360}deg)`] },
        { duration: ROUND_MS, iterations: Infinity },
      )
      return () => {
        rest(angleOf(e))
        turning.cancel()
      }
    }
    const to = broken === null ? (at * 360) / parts : crackAt(broken, parts)
    const end =
      broken !== null ? { passed: broken, broken, whole: false } : at === 0 || at === parts ? WHOLE : { ...OPEN, passed: Math.floor(at) }
    const { degrees, passes } = wayTo(now, to, parts)
    if (calm || degrees < 0.5) {
      rest(to)
      return setShown(end)
    }
    const duration = 500 + degrees * 5
    setShown({ ...OPEN, passed: Math.floor((now * parts) / 360) })
    const timers = passes.map(({ part, after }) => setTimeout(() => setShown({ ...OPEN, passed: part + 1 }), duration * after))
    const going = e.animate({ transform: [`rotate(${now}deg)`, `rotate(${now + degrees}deg)`] }, { duration, fill: 'forwards' })
    going.onfinish = () => {
      rest(to)
      going.cancel()
      setShown(end)
    }
    return () => {
      timers.forEach(clearTimeout)
      if (going.playState !== 'running') return
      going.onfinish = null
      rest(angleOf(e))
      going.cancel()
    }
  }, [at, broken, parts])
  const look = (nth: number) => {
    if (shown.broken === nth) return 'red'
    return (lit === null ? shown.whole || nth < shown.passed : lit === nth) ? 'on' : undefined
  }
  return (
    <div className="ring">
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
      <div className="arm" ref={arm}>
        <i />
      </div>
      <div className="say">{children}</div>
    </div>
  )
}
