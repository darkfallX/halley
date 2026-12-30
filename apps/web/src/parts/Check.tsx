import { type AccountSwaps, lostMoney } from '@orbit/sdk'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { halley, useLoad } from '../lib/api.ts'
import { commas, day } from '../lib/format.ts'
import { Count } from './Count.tsx'
import { Says } from './Says.tsx'
import { Became, Trouble, Waiting } from './States.tsx'
import { NoSwaps, about, cents, checkedIn, useSwaps } from './Week.tsx'
import { Whose } from './Whose.tsx'

/** What anybody's own swaps lost. Before somebody asks, the card beside it shows what everybody lost this week. */
export function Check() {
  const [who, setWho] = useState<string | null>(null)
  return (
    <>
      <div>
        <h2>Did your swaps lose money?</h2>
        <Whose who={who ?? undefined} onPick={setWho} />
      </div>
      <div className="found">{who ? <Theirs key={who} who={who} /> : <Everybody />}</div>
    </>
  )
}

function Theirs({ who }: { who: string }) {
  const { data, error, lost, again } = useLoad(() => halley.accountSwaps(who), null, who)
  if (!data) return error ? <Trouble {...(lost ? {} : { again })}>{error}</Trouble> : <Waiting>Checking its swaps</Waiting>
  return (
    <>
      <Says seen={data} />
      {data.lost > 0 && <Worst of={data} />}
      <Link className="b" to={`/account/${who}`}>
        See its swaps
      </Link>
    </>
  )
}
const Worst = ({ of }: { of: AccountSwaps }) => (
  <ul className="lines">
    {of.worst
      .filter(lostMoney)
      .slice(0, 3)
      .map(s => (
        <li key={s.tx}>
          <span>
            {about(s.paid)} {s.from} <Became /> {about(s.got)} {s.to}
            <small>{day(s.at)}</small>
          </span>
          <b className="alarm">{cents(s.lost)}</b>
        </li>
      ))}
  </ul>
)

/** This week's real swaps, read from Stellar and checked. Nothing is asked before somebody is on the way here. */
function Everybody() {
  const [near, setNear] = useState(false)
  const here = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const watch = new IntersectionObserver(([seen]) => seen?.isIntersecting && (watch.disconnect(), setNear(true)), { rootMargin: '900px' })
    watch.observe(here.current!)
    return () => watch.disconnect()
  }, [])
  return (
    <div className="card week" ref={here}>
      <h3>Everybody, this week</h3>
      {near ? (
        <Week />
      ) : (
        <Lines checked="…" lost="…">
          …
        </Lines>
      )}
      <div className="go">
        <Link className="b small" to="/swaps">
          See the swaps
        </Link>
      </div>
    </div>
  )
}
function Week() {
  const load = useSwaps()
  if (!load.data?.current) return <NoSwaps of={load} />
  return (
    <Lines checked={commas(checkedIn(load.data))} lost={String(load.data.lost)}>
      <Count>{cents(load.data.lostInAll)}</Count>
    </Lines>
  )
}
const Lines = ({ checked, lost, children }: { checked: string; lost: string; children: ReactNode }) => (
  <>
    <p>
      Swaps checked<b>{checked}</b>
    </p>
    <p>
      Lost 0.5% and 10¢ or more<b>{lost}</b>
    </p>
    <div className="lost">
      Gone<b>{children}</b>
    </div>
  </>
)
