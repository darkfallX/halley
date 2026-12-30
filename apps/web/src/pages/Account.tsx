import type { AccountSwaps } from '@orbit/sdk'
import { commas } from '../lib/format.ts'
import { Link, useNavigate, useParams } from 'react-router'
import { pasted } from '../lib/account.ts'
import { type Loaded, halley, useLoad } from '../lib/api.ts'
import { Says } from '../parts/Says.tsx'
import { Trouble, Waiting } from '../parts/States.tsx'
import { SwapList } from '../parts/SwapList.tsx'
import { EXAMPLE_ACCOUNT, Whose } from '../parts/Whose.tsx'

/** What anybody's own swaps lost, from Stellar's public record. */
export default function Account() {
  const { who } = useParams()
  const go = useNavigate()
  // An address can be typed by hand too, so it is looked at like what somebody pasted.
  const asked = who ? pasted(who) : null
  return (
    <main className="page">
      <section className="pay">
        <h1>Did your swaps lose money?</h1>
        <p className="big">Paste a Stellar account.</p>
        <Whose who={who} onPick={found => go(`/account/${found}`)} />
        {asked?.kind === 'good' && <Said key={asked.who} who={asked.who} example={who === EXAMPLE_ACCOUNT} />}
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
      <Says seen={seen}>{example && 'The account behind the swap of 24 December. Not ours.'}</Says>
      {checked > 0 && (
        <div className="sheets">
          {lost > 0 && <SwapList title="The largest losses" swaps={seen.worst} />}
          {lost > 0 && (
            <section className="sheet">
              <h2>Stop the next one</h2>
              <p>Halley can raise your minimum before you sign.</p>
              <div className="go">
                <Link className="b" to="/addon">
                  Try the add-on
                </Link>
                <Link className="b two" to="/fix">
                  Fix one by hand
                </Link>
              </div>
            </section>
          )}
          <SwapList title="The newest swaps" swaps={seen.latest} />
          <section className="sheet">
            <details>
              <summary>How we check</summary>
              <p>
                Lost means at least 0.5% and 10 cents below the real price. We take three prices around that minute from Stellar's own
                exchange, and use the lowest.
              </p>
              <p>
                We read swaps between USDC, EURC and XLM, also inside payments. Offers that wait for a buyer are left out.
                {others > 0 && ` ${commas(others)} more could not be checked, mostly because of other coins.`}
              </p>
            </details>
          </section>
        </div>
      )}
    </>
  )
}

const NotYet = ({ of: { error, lost, again } }: { of: Loaded<AccountSwaps> }) => (
  <div className="answer">{error ? <Trouble {...(lost ? {} : { again })}>{error}</Trouble> : <Waiting>Reading its swaps</Waiting>}</div>
)
