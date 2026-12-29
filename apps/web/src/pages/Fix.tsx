import { type PriceNow, type Protected, protectedBy } from '@orbit/sdk'
import { type FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { halley, useNow } from '../lib/api.ts'
import { useAnswer } from '../lib/ask.ts'
import { explorer } from '../lib/format.ts'
import { SAMPLE } from '../lib/sample.ts'
import { Code } from '../parts/Code.tsx'
import { Trouble, Tx, Waiting } from '../parts/States.tsx'
import { Thirty } from '../parts/Thirty.tsx'
import { about } from '../parts/Week.tsx'

const price = () => halley.price()
/** A price is good for three minutes. */
const AGAIN_MS = 60_000
const IN_CODE = `import { Halley } from 'halley-sdk'

const halley = new Halley('${location.origin}')
const { transaction, answer, why } = await halley.protect(unsigned)

// Sign \`transaction\` in place of the one you had.`

/** Raises the minimum of a payment that nobody signed yet. All of it happens in the visitor's own browser. */
export default function Fix() {
  const [text, setText] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const { answer, asking, error, ask } = useAnswer(price)
  const [secret, setSecret] = useState(false)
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
  const submit = (e: FormEvent) => {
    e.preventDefault()
    fix(text)
  }
  return (
    <main className="page">
      <section className="pay">
        <h1>Pay the right amount, or nothing moves.</h1>
        <p>Paste a swap before you sign it. We raise its minimum to the real price. If less would arrive, Stellar cancels it.</p>
        <form className="ask paste" onSubmit={submit}>
          <label className="money">
            <span className="unseen">The payment to sign</span>
            <textarea
              rows={3}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="AAAAAgAAAAB…"
              value={text}
              aria-describedby="fix-hint"
              onChange={e => {
                setText(e.target.value)
                setAsked(null)
                setSecret(false)
              }}
            />
          </label>
          <button className="b" disabled={!text.trim() || asking}>
            Fix it
          </button>
          <button className="b two" type="button" disabled={asking} onClick={() => fix(SAMPLE)}>
            Try a real one
          </button>
        </form>
        <p className="hint" id="fix-hint" role={secret ? 'alert' : undefined}>
          {secret
            ? 'That is a secret key. Never paste it anywhere. We did not send it, and we cleared the field.'
            : 'The payment never leaves this page. We only fetch a price.'}
        </p>
        {asked && (
          <div className="fixed">
            {answer ? (
              <Said price={answer} payment={asked} />
            ) : error ? (
              <Trouble again={() => fix(asked)}>{error}</Trouble>
            ) : (
              <Waiting>Fetching the price</Waiting>
            )}
          </div>
        )}
      </section>
      <div className="sheets">
        <Thirty />
        <section className="sheet">
          <h2>In your browser</h2>
          <p>The add-on does this by itself. Press Swap on Soroswap, Aquarius or StellarX, and your wallet opens with a fair minimum.</p>
          <div className="go">
            <Link className="b" to="/addon">
              Try the add-on
            </Link>
          </div>
        </section>
        <section className="sheet">
          <h2>In a wallet</h2>
          <p>
            We put it on the signing screen of a copy of Varial, the Stellar wallet that used to be called Freighter. You see what the app
            asks for, what your money is worth, and one switch.
          </p>
          <figure className="shot">
            <img
              src="/wallet.webp"
              width="688"
              height="1248"
              loading="lazy"
              alt="The wallet's signing screen with the fair minimum on it"
            />
          </figure>
          <div className="go">
            <Tx href="https://github.com/darkfallX/halley/tree/main/examples/varial">Build it yourself</Tx>
          </div>
        </section>
        <section className="sheet">
          <h2>In your app</h2>
          <p>One line before you sign. It has no dependencies, and it needs no key.</p>
          <Code text={IN_CODE} name="TypeScript" />
          <div className="go">
            <Link className="b two" to="/build#app">
              Install it
            </Link>
          </div>
        </section>
      </div>
    </main>
  )
}

const HEAD: Record<Protected['answer'], string> = { raised: 'or nothing.', 'fair already': 'Fair already.', 'cannot tell': 'No change.' }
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
          <p>
            The {about(swap.paid)} {swap.from} are worth {about(fair)} {swap.to} right now. The app asked for {about(swap.minimum)}.
          </p>
        ) : (
          <p>{why}</p>
        )}
        {isRaised && (
          <small>
            {payment === SAMPLE ? 'The same payment as on 24 December, at the price of this minute.' : 'Nothing else in it changed.'}
          </small>
        )}
      </div>
      {isRaised && <Code text={transaction} name={swap?.signed ? 'Sign this one again' : 'Sign this one'} />}
      {fair && <Tx href={explorer.testnet(price.tx)}>The price it used, written on Stellar</Tx>}
    </>
  )
}
