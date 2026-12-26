import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { halley, useNow } from '../lib/api.ts'
import { amountIn, atomsOf, useAnswer } from '../lib/ask.ts'
import { standing } from '../lib/limits.ts'
import { Last } from '../parts/Last.tsx'
import { Ring } from '../parts/Ring.tsx'
import { Tx } from '../parts/States.tsx'
import { Start } from '../parts/Start.tsx'
import { Verdict } from '../parts/Verdict.tsx'
import { PITCH, PROMISE, PROOF } from '../words.ts'

export function Home() {
  return (
    <main className="home">
      <section className="top">
        <Ring>
          <h1>{PITCH}</h1>
          <p>{PROMISE}</p>
          <Start>Break it in secret</Start>
        </Ring>
        <Last />
      </section>
      <Send />
      <section className="proof" id="proof">
        <h2>Don't take our word for it.</h2>
        <dl>
          {PROOF.map(({ number, means, say, to }) => (
            <div key={number}>
              <dt>{number}</dt>
              <dd>
                {means}{' '}
                {to.startsWith('/') ? (
                  <Link className="tx" to={to}>
                    {say}
                  </Link>
                ) : (
                  <Tx href={to}>{say}</Tx>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <Link className="b two" to="/build">
          For builders and judges
        </Link>
      </section>
    </main>
  )
}

const EVERY = 5_000
/** The question every payer has, for the real network. It asks by itself once somebody gets here, and not before. */
function Send() {
  const [text, setText] = useState('1,000')
  const [to, setTo] = useState('EURC')
  const { answer, asking, error, ask } = useAnswer(halley.maySend)
  const amount = amountIn(text)
  const question = { from: 'USDC', to, amount: amount ?? '', maxLoss: 0.5 }
  const now = useNow(!!answer, EVERY)
  // The page looks at the clock every few seconds, so a "go" ends a little early and never late.
  const may = amount ? standing(answer, question, now + EVERY) : null
  const again = (to: string) => void (amount && ask({ from: 'USDC', to, amount, maxLoss: '0.5' }))
  const here = useRef<HTMLElement>(null)
  useEffect(() => {
    const watch = new IntersectionObserver(([seen]) => {
      if (!seen?.isIntersecting) return
      watch.disconnect()
      again(to)
    })
    watch.observe(here.current!)
    return () => watch.disconnect()
  }, [])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    again(to)
  }
  return (
    <section className="pay" id="send" ref={here}>
      <h2>Can I send this now?</h2>
      <form className="ask" onSubmit={submit}>
        <label className="money">
          <span className="unseen">Amount in USDC</span>
          <input inputMode="decimal" autoComplete="off" value={text} aria-invalid={!amount} onChange={e => setText(e.target.value)} />
          <span aria-hidden="true">USDC</span>
        </label>
        <select
          aria-label="Turn it into"
          value={to}
          onChange={e => {
            setTo(e.target.value)
            again(e.target.value)
          }}
        >
          <option value="EURC">to EURC</option>
          <option value="XLM">to XLM</option>
        </select>
        <button className="b" disabled={!amount || asking}>
          Ask
        </button>
      </form>
      <Verdict said={answer} may={may} now={now} atoms={amount ? atomsOf(amount) : 0n} asking={asking} error={error} />
      <p className="hint">
        Asked on the real network. We only look, and send nothing.{' '}
        <Link className="tx" to={`/size?from=USDC&to=${to}${amount ? `&amount=${amount}` : ''}`}>
          See every way
        </Link>
      </p>
    </section>
  )
}
