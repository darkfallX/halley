import { A_LOSS, type Way, gone, waysToEuros } from '@orbit/sdk'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { halley, useLoad, useNow } from '../lib/api.ts'
import { ago, coins } from '../lib/format.ts'
import { Trouble, Waiting } from './States.tsx'

const AMOUNTS = ['1000000000', '10000000000', '100000000000']

/** The same payment on every way that we watch on the real network, and what the wrong one costs right now. */
export function Losses() {
  const [amount, setAmount] = useState(AMOUNTS[1]!)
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
    <section className="pay wrong" id="losses" ref={here}>
      <h2>What does the wrong way cost?</h2>
      <p>Compare USDC to EURC quotes on Stellar mainnet. The dollar amounts show how far each quote falls below the reference price.</p>
      <div className="switch" role="group" aria-label="How much is sent">
        {AMOUNTS.map(a => (
          <button key={a} aria-pressed={a === amount} onClick={() => setAmount(a)}>
            ${coins(a)}
          </button>
        ))}
      </div>
      <div className="cost">{near ? <Now amount={amount} /> : <p className="state">Looking at the real network</p>}</div>
    </section>
  )
}

function Now({ amount }: { amount: string }) {
  const { data, error, again } = useLoad(halley.mirror, 30_000)
  const now = useNow(true, 5_000)
  if (!data) return error ? <Trouble again={again}>{error}</Trouble> : <Waiting>Looking at the real network</Waiting>
  const ways = waysToEuros(data, amount)
  const known = ways.filter(w => w.lossBps !== null)
  const worst = known.at(-1)
  // An old look must not pass for today's market.
  if (!data.current || !worst)
    return <Trouble again={again}>We cannot see the real network right now, so we will not guess. We look again every minute.</Trouble>
  return (
    <>
      <Worst way={worst} amount={amount} />
      <ul className="lanes">
        {ways.map(w => (
          <Lane key={w.route} way={w} amount={amount} />
        ))}
      </ul>
      <p className="hint">Quoted {ago(data.latest!.at, now)}. We only look, and send no real money.</p>
    </>
  )
}

function Worst({ way: { name, lossBps }, amount }: { way: Way; amount: string }) {
  const sent = `$${coins(amount)}`
  if (lossBps! < A_LOSS)
    return (
      <div className="answer">
        <strong key={amount}>Within 0.5%.</strong>
        <p>The quotes we received for {sent} are within 0.5% of the reference price or better.</p>
      </div>
    )
  return (
    <div className="answer wait">
      <strong key={amount}>{gone(amount, lossBps!)}</strong>
      <p>
        below the reference price on {sent}. That’s the quote from {name.replace(/^The /, 'the ')}.
      </p>
    </div>
  )
}

function Lane({ way: { name, arrives, lossBps, refused }, amount }: { way: Way; amount: string }) {
  const lost = lossBps !== null && lossBps >= A_LOSS
  return (
    <li>
      <b>{name}</b>
      <span className={lost ? 'alarm' : undefined}>
        {lossBps === null ? (refused ? 'Refused' : 'Cannot tell') : lossBps === 0 ? 'At or above' : `${gone(amount, lossBps)} below`}
      </span>
      <i className={lossBps === null ? 'lane blank' : lost ? 'lane split' : 'lane'} aria-hidden="true">
        <i style={{ '--gone': (lossBps ?? 10_000) / 10_000 } as CSSProperties} />
      </i>
      <small>
        {arrives === null ? (refused ? 'Nothing would go through' : 'We could not find out') : `${coins(arrives, 2)} EURC quoted`}
      </small>
    </li>
  )
}
