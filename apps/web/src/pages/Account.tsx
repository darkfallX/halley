import { type AccountSwaps, REAL_LOSS } from '@orbit/sdk'
import { type FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { type Pasted, pasted } from '../lib/account.ts'
import { type Loaded, halley, useLoad } from '../lib/api.ts'
import { Trouble, Waiting } from '../parts/States.tsx'
import { SwapList } from '../parts/SwapList.tsx'
import { about, day } from '../parts/Week.tsx'

const WRONG: Record<Exclude<Pasted['kind'], 'good'>, string> = {
  secret: 'That is a secret key. Never paste it anywhere. We did not send it, and we cleared the field.',
  contract: 'That is a contract. We read accounts, which start with G.',
  unknown: 'That is not a Stellar account. It starts with G and has 56 letters and numbers.',
}

/** What anybody's own swaps lost, from Stellar's public record. */
export default function Account() {
  const { who } = useParams()
  const go = useNavigate()
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const example = who === REAL_LOSS.tx
  // An address can be typed by hand too, so it is looked at like what somebody pasted.
  const asked = who ? pasted(who) : null
  useEffect(() => {
    setText(asked?.kind === 'good' && !example ? asked.who : '')
    setWrong(asked && asked.kind !== 'good' ? WRONG[asked.kind] : null)
  }, [who])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found = pasted(text)
    if (found.kind === 'good') return go(`/account/${found.who}`)
    if (found.kind === 'secret') setText('')
    setWrong(WRONG[found.kind])
  }
  return (
    <main className="page">
      <section className="pay">
        <h1>Did your swaps lose money?</h1>
        <p>Paste a Stellar account. We put each of its swaps next to the real price.</p>
        <form className="ask whose" onSubmit={submit}>
          <label className="money">
            <span className="unseen">Stellar account</span>
            <input
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="G…"
              value={text}
              aria-invalid={!!wrong}
              aria-describedby="account-hint"
              onChange={e => {
                setText(e.target.value)
                setWrong(null)
              }}
            />
          </label>
          <button className="b" disabled={!text.trim()}>
            Check
          </button>
        </form>
        <p className="hint" id="account-hint" role={wrong ? 'alert' : undefined}>
          {wrong ?? 'We only read. No wallet and no key.'}
        </p>
        {!who && (
          <Link className="b two" to={`/account/${REAL_LOSS.tx}`}>
            Try a real one
          </Link>
        )}
        {asked?.kind === 'good' && <Said key={asked.who} who={asked.who} example={example} />}
      </section>
    </main>
  )
}

function Said({ who, example }: { who: string; example: boolean }) {
  const load = useLoad(() => halley.accountSwaps(who), null, who)
  const seen = load.data
  if (!seen) return <NotYet of={load} />
  const { checked, lost, notChecked } = seen
  const others = notChecked.notFollowed + notChecked.noPrice
  return (
    <>
      <div className={`answer ${lost ? 'wait' : checked ? 'go' : 'quiet'}`} role="status">
        <strong>{lost ? `$${about(seen.lostInAll)}` : checked ? 'Fair prices.' : 'No answer.'}</strong>
        <p>{verdict(seen)}</p>
        {example && <small>The account behind the swap of 24 December. It is not ours.</small>}
      </div>
      {checked > 0 && (
        <div className="sheets">
          {lost > 0 && <SwapList title="The largest losses" swaps={seen.worst} />}
          {lost > 0 && (
            <section className="sheet">
              <h2>How to stop the next one</h2>
              <p>
                Set each payment's minimum 0.5% below the real price. {lost === 1 ? 'This swap' : `All ${lost} of these swaps`} would have
                been refused, and the money kept. Halley works that minimum out for you before you send.
              </p>
              <div className="go">
                <Link className="b" to="/size">
                  Ask before you send
                </Link>
                <Link className="b two" to="/build">
                  Put it in your program
                </Link>
              </div>
            </section>
          )}
          <SwapList title="The newest swaps" swaps={seen.latest} />
          <section className="sheet">
            <h2>How we check</h2>
            <p>
              We read swaps between USDC, EURC and XLM: at exchanges, and inside payments that change the coin.
              {others > 0 && ` We could not check ${others.toLocaleString('en-US')} others, mostly because of other coins.`} Offers that
              wait for a buyer are not swaps, so we leave them out.
            </p>
            <p>For each we take three prices around that minute from Stellar's own exchange, and use the lowest.</p>
          </section>
        </div>
      )}
    </>
  )
}

const NotYet = ({ of: { error, lost, again } }: { of: Loaded<AccountSwaps> }) => (
  <div className="answer">
    {error ? (
      <Trouble {...(lost ? {} : { again })}>{error}</Trouble>
    ) : (
      <Waiting>Reading the account's record. It can take some seconds</Waiting>
    )}
  </div>
)

function verdict({ checked, lost, notChecked, since, stopped }: AccountSwaps) {
  const when = stopped === 'much' ? `since ${day(since)}` : 'in the last 90 days'
  const many = (n: number) => `${n.toLocaleString('en-US')} swap${n === 1 ? '' : 's'}`
  if (lost) return `lost on ${lost.toLocaleString('en-US')} of ${many(checked)} ${when}. Each got 0.5% or more too little.`
  if (checked) return checked === 1 ? `Its one swap ${when} was fine.` : `None of its ${many(checked)} ${when} lost 0.5% or more.`
  if (notChecked.notFollowed) return `Its ${many(notChecked.notFollowed)} ${when} went through coins that we do not follow.`
  if (notChecked.noPrice) return `There was no price to hold its ${many(notChecked.noPrice)} ${when} against.`
  return `This account swapped nothing ${when}.`
}
