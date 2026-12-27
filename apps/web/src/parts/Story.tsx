import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { isCalm } from '../lib/motion.ts'
import { EXAMPLE, PITCH, PLAINLY, PROMISE, STORY } from '../words.ts'
import { Last } from './Last.tsx'
import { Ring } from './Ring.tsx'
import { Start } from './Start.tsx'

/** The ring leans a little towards the mouse. The style sheet makes it glide there. */
function lean(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse' || isCalm()) return
  const part = (at: number, all: number) => (at / all - 0.5).toFixed(3)
  e.currentTarget.style.setProperty('--x', part(e.clientX, innerWidth))
  e.currentTarget.style.setProperty('--y', part(e.clientY, innerHeight))
}

/** The ring stays on the screen while the visitor scrolls, and the dollar flies from one step of the story to the next. */
export function Story() {
  const [step, setStep] = useState(0)
  const story = useRef<HTMLElement>(null)
  useEffect(() => {
    // One line across the middle of the screen. The part of the story that crosses it is the one we tell.
    const watch = new IntersectionObserver(
      seen => {
        for (const { isIntersecting, target } of seen) if (isIntersecting) setStep(Number((target as HTMLElement).dataset.step))
      },
      { rootMargin: '-50% 0px -50% 0px' },
    )
    for (const part of story.current!.querySelectorAll('[data-step]')) watch.observe(part)
    return () => watch.disconnect()
  }, [])
  const { at, broken } = STORY[step - 1] ?? { at: 0, broken: null }
  return (
    <section className="story" ref={story} onPointerMove={lean}>
      <div className="top">
        <div className="paths" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <Ring at={at} broken={broken} either>
          <div className="steps">
            <div className={step === 0 ? 'step now' : 'step'}>
              <h1>{PITCH}</h1>
              <p>{PROMISE}</p>
              <Start>Break it in secret</Start>
            </div>
            {STORY.map(({ title, text }, nth) => (
              <div key={title} className={step === nth + 1 ? 'step now' : 'step'} aria-hidden="true">
                <h2>{title}</h2>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </Ring>
        <div className="below">
          <Link className={step === 0 ? 'plainly' : 'plainly gone'} to="/size?from=USDC&to=EURC&amount=1000" tabIndex={step === 0 ? 0 : -1}>
            {PLAINLY}
          </Link>
          <Link className={step === 0 ? 'example tx' : 'example tx gone'} to={`/round/${EXAMPLE}`} tabIndex={step === 0 ? 0 : -1}>
            See a recorded test
          </Link>
          <Last />
        </div>
        <a className={step === 0 ? 'cue' : 'cue gone'} href="#losses" tabIndex={step === 0 ? 0 : -1}>
          <span className="unseen">What does the wrong way cost?</span>
          <i />
        </a>
      </div>
      <ol className="unseen">
        {STORY.map(({ title, text }) => (
          <li key={title}>
            {title} {text}
          </li>
        ))}
      </ol>
      <div className="marks-of-story" aria-hidden="true">
        {[0, ...STORY.map((_, nth) => nth + 1)].map(nth => (
          <div key={nth} data-step={nth} />
        ))}
      </div>
    </section>
  )
}
