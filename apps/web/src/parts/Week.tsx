import type { CheckedSwap, RealSwaps } from '@orbit/sdk'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { type Loaded, halley, useLoad } from '../lib/api.ts'
import { Trouble, Waiting } from './States.tsx'

/** Dollars and cents, from whole base units. */
export const cents = (atoms: string) => `$${(Number(BigInt(atoms)) / 1e7).toFixed(2)}`
/** Two decimals, rounded as people do. */
export const about = (atoms: string) =>
  (Number(BigInt(atoms)) / 1e7).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const checkedIn = ({ places }: RealSwaps) => places.reduce((all, p) => all + p.checked, 0)
export const useSwaps = () => useLoad(halley.swaps, 30_000)

/** What to say while there is no report to go by. An old or half-read week must not pass for this one. */
export function NoSwaps({ of: { data, error, again } }: { of: Loaded<RealSwaps> }) {
  if (!data && error) return <Trouble again={again}>{error}</Trouble>
  if (!data) return <Waiting>Reading this week's swaps</Waiting>
  return (
    <Trouble again={again}>
      We are still reading this week's swaps. That takes a few minutes after a start, so please look again soon.
    </Trouble>
  )
}

/** What real people lost on real swaps in the last seven days. */
export function Week() {
  const [near, setNear] = useState(false)
  const here = useRef<HTMLElement>(null)
  useEffect(() => {
    // Nothing is asked before somebody is on the way here.
    const watch = new IntersectionObserver(([seen]) => seen?.isIntersecting && (watch.disconnect(), setNear(true)), {
      rootMargin: '600px',
    })
    watch.observe(here.current!)
    return () => watch.disconnect()
  }, [])
  return (
    <section className="pay wrong" id="week" ref={here}>
      <h2>How often does it happen?</h2>
      <p>We read this week's real swaps on two exchanges, and compare each price with Stellar's own exchange.</p>
      <div className="cost">{near ? <Lost /> : <p className="state">Reading this week's swaps</p>}</div>
    </section>
  )
}

function Lost() {
  const load = useSwaps()
  if (!load.data?.current) return <NoSwaps of={load} />
  const { lost, lostInAll, worst } = load.data
  const all = checkedIn(load.data).toLocaleString('en-US')
  return (
    <>
      <div className={lost ? 'answer wait' : 'answer'}>
        <strong key={lost}>{lost ? `${lost} of ${all}` : `None of ${all}`}</strong>
        <p>{lost ? `real swaps lost 0.5% or more. ${cents(lostInAll)} together.` : 'real swaps lost 0.5% or more.'}</p>
      </div>
      <ul className="lanes">
        {worst.slice(0, 3).map(s => (
          <SwapLane key={s.tx} swap={s} />
        ))}
      </ul>
      <div className="go">
        <Link className="b" to="/account">
          Check your account
        </Link>
        <Link className="b two" to="/swaps">
          See the swaps
        </Link>
      </div>
    </>
  )
}

export const day = (at: string) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
export function SwapLane({ swap: s }: { swap: CheckedSwap }) {
  return (
    <li>
      <b>
        {about(s.paid)} {s.from}, {day(s.at)}
      </b>
      <span className="alarm">{cents(s.lost)} less</span>
      <i className="lane split" aria-hidden="true">
        <i style={{ '--gone': s.lossBps / 10_000 } as CSSProperties} />
      </i>
    </li>
  )
}
