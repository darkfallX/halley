import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { REAL_LOSS } from '@orbit/sdk'
import { explorer } from '../lib/format.ts'
import { isCalm } from '../lib/motion.ts'
import { AGAIN, PITCH, PLAINLY, PROMISE, STORY } from '../words.ts'
import { Last } from './Last.tsx'
import { Ring } from './Ring.tsx'
import { Sky } from './Sky.tsx'
import { Start } from './Start.tsx'
import { Tx } from './States.tsx'

/** The first screen. */
export function Hero() {
  return (
    <section className="top hero">
      <Sky />
      <Ring>
        <h1>{PITCH}</h1>
        <p>{PROMISE}</p>
        <Start>Break it in secret</Start>
      </Ring>
      <div className="below">
        <Link className="plainly" to="/addon">
          {PLAINLY} <span>Try the add-on</span>
        </Link>
        <Last />
      </div>
    </section>
  )
}

/** How long each part of the story stays before the next one comes. */
const NEXT_MS = 3_200

/** What a bad price did to somebody on the real network. It plays once by itself when somebody gets here, and never holds the page. All of it can be read at any time. */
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
    <section className="story" id="real" ref={here}>
      <Ring at={plays || step ? at : 0} broken={broken} either>
        <b key={inside} className={broken === null ? 'inside' : 'inside alarm'} aria-hidden="true">
          {inside}
        </b>
      </Ring>
      <div>
        <h2>This really happened.</h2>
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
        <div className="go">
          <Link className="b" to="/addon">
            Press Swap yourself
          </Link>
          <Link className="b two" to={`/break/${AGAIN}`}>
            Watch it run again
          </Link>
          <Tx href={explorer.mainnet(REAL_LOSS.tx)}>The real swap on Stellar</Tx>
        </div>
      </div>
    </section>
  )
}
