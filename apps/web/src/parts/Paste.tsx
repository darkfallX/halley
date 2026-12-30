import { type PriceNow, type Protected, protectedBy } from '@orbit/sdk'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { halley, useNow } from '../lib/api.ts'
import { useAnswer } from '../lib/ask.ts'
import { explorer } from '../lib/format.ts'
import { SAMPLE } from '../lib/sample.ts'
import { Code } from './Code.tsx'
import { Trouble, Tx, Waiting } from './States.tsx'
import { about } from './Week.tsx'

const price = () => halley.price()
/** A price is good for three minutes. */
const AGAIN_MS = 60_000

/** Raises the minimum of a payment that nobody signed yet. All of it happens in the visitor's own browser. */
export function Paste() {
  const [text, setText] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const { answer, asking, error, ask } = useAnswer(price)
  const [secret, setSecret] = useState(false)
  const hint = useId()
  const said = useRef<HTMLDivElement>(null)
  const fix = (payment: string) => {
    // A secret key must not even stay on the screen.
    const isSecret = /\bS[A-Z2-7]{55}\b/i.test(payment)
    setSecret(isSecret)
    setText(isSecret ? '' : payment)
    setAsked(isSecret ? null : payment.replace(/\s/g, ''))
    if (!isSecret) void ask(undefined)
  }
  useEffect(() => {
    if (!asked) return
    const again = setInterval(() => void ask(undefined), AGAIN_MS)
    return () => clearInterval(again)
  }, [asked])
  // On a small screen the answer would come below the edge. A new price a minute later must not move the page again.
  const isAnswered = asked !== null && answer !== null
  useEffect(() => {
    if (isAnswered) said.current?.scrollIntoView({ block: 'nearest' })
  }, [isAnswered, asked])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    fix(text)
  }
  return (
    <>
      <form className="paste" onSubmit={submit}>
        <label>
          <span className="unseen">The payment to sign</span>
          <textarea
            rows={3}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="AAAAAgAAAAB…"
            value={text}
            aria-describedby={hint}
            onChange={e => {
              setText(e.target.value)
              setAsked(null)
              setSecret(false)
            }}
          />
        </label>
        <div className="go">
          <button className="b" disabled={!text.trim() || asking}>
            Fix it
          </button>
          <button className="b two" type="button" disabled={asking} onClick={() => fix(SAMPLE)}>
            Try a real one
          </button>
        </div>
      </form>
      <p className="hint" id={hint} role={secret ? 'alert' : undefined}>
        {secret ? 'That is a secret key. Never paste it anywhere. We cleared it, and sent nothing.' : 'It never leaves your browser.'}
      </p>
      {asked && (
        <div className="fixed" ref={said}>
          {answer ? (
            <Said price={answer} payment={asked} />
          ) : error ? (
            <Trouble again={() => fix(asked)}>{error}</Trouble>
          ) : (
            <Waiting>Fetching the price</Waiting>
          )}
        </div>
      )}
    </>
  )
}

const HEAD: Record<Protected['answer'], string> = { raised: 'or nothing', 'fair already': 'Fair already', 'cannot tell': 'No change' }
function Said({ price, payment }: { price: PriceNow; payment: string }) {
  const now = useNow(true, 5_000)
  const { answer, why, swap, minimum, fair, transaction } = protectedBy(price, payment, 0.5, now)
  const isRaised = answer === 'raised'
  return (
    <>
      <div className={`answer ${isRaised ? 'go' : 'quiet'}`} role="status">
        <strong>
          {isRaised && <span>{about(minimum!)} </span>}
          {HEAD[answer]}
        </strong>
        {swap && fair ? (
          <dl className="calls">
            <div>
              <dt>
                {about(swap.paid)} {swap.from} now
              </dt>
              <dd>
                {about(fair)} {swap.to}
              </dd>
            </div>
            <div>
              <dt>The app accepts</dt>
              <dd>{about(swap.minimum)}</dd>
            </div>
          </dl>
        ) : (
          <p>{why}</p>
        )}
        {isRaised && (
          <small>{payment === SAMPLE ? "The payment of 24 December, at this minute's price." : 'Nothing else in it changed.'}</small>
        )}
      </div>
      {isRaised && <Code text={transaction} name={swap?.signed ? 'Sign this one again' : 'Sign this one'} />}
      {fair && <Tx href={explorer.testnet(price.tx)}>The price, on Stellar</Tx>}
    </>
  )
}
