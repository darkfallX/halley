import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useStatus } from '../lib/api.ts'
import { isCalm } from '../lib/motion.ts'
import { EXAMPLE, PITCH, PLAINLY, PROMISE, STORY } from '../words.ts'
import { Last } from './Last.tsx'
import { Ring } from './Ring.tsx'
import { Start } from './Start.tsx'

/** The first screen: the ring, and around it one dot for each of the last dollars that we sent. */
export function Hero() {
  return (
    <section className="top hero">
      <div className="round">
        <Dollars />
        <Ring>
          <h1>{PITCH}</h1>
          <p>{PROMISE}</p>
          <Start>Break it in secret</Start>
        </Ring>
      </div>
      <div className="below">
        <Link className="plainly" to="/size?from=USDC&to=EURC&amount=1000">
          {PLAINLY}
        </Link>
        <Last />
      </div>
    </section>
  )
}

/** Real laps, newest at the top. Gold came home and red did not. A lap that we dropped ourselves is faint, and is no news about the route. */
function Dollars() {
  const { data } = useStatus()
  const laps = data?.laps.filter(l => l.how !== 'flying') ?? []
  return (
    <svg className={laps.length ? 'dollars here' : 'dollars'} viewBox="-100 -100 200 200" aria-hidden="true">
      {laps.map(({ id, how }, nth) => {
        const angle = (-2 * Math.PI * nth) / laps.length
        return (
          <circle key={id} className={how === 'our fault' ? 'ours' : how} cx={98 * Math.sin(angle)} cy={-98 * Math.cos(angle)} r="1.15" />
        )
      })}
    </svg>
  )
}

/** How long each part of the story stays before the next one comes. */
const NEXT_MS = 3_200

/** What happens when a pool cheats. It plays once by itself when somebody gets here, and never holds the page. All of it can be read at any time. */
export function Story() {
  const [step, setStep] = useState(0)
  const [plays, setPlays] = useState(false)
  const here = useRef<HTMLElement>(null)
  useEffect(() => {
    if (isCalm()) return setStep(2)
    const watch = new IntersectionObserver(([seen]) => seen?.isIntersecting && (watch.disconnect(), setPlays(true)), { threshold: 0.45 })
    watch.observe(here.current!)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    if (!plays || step === STORY.length - 1) return
    const timer = setTimeout(() => setStep(step + 1), NEXT_MS)
    return () => clearTimeout(timer)
  }, [plays, step])
  const { at, broken, inside } = STORY[step]!
  return (
    <section className="story" ref={here}>
      <Ring at={plays || step ? at : 0} broken={broken} either>
        <b key={inside} className={broken === null ? 'inside' : 'inside alarm'} aria-hidden="true">
          {inside}
        </b>
      </Ring>
      <div>
        <h2>What if a pool cheats?</h2>
        <ol>
          {STORY.map(({ title }, nth) => (
            <li key={title}>
              <button
                aria-pressed={nth === step}
                onClick={() => {
                  setPlays(false)
                  setStep(nth)
                }}
              >
                {title}
              </button>
            </li>
          ))}
        </ol>
        <Link className="b two" to={`/round/${EXAMPLE}`}>
          See a recorded test
        </Link>
      </div>
    </section>
  )
}
