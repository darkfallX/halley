import { REAL_LOSS, type RealSwaps, halleysMinimum } from '@orbit/sdk'
import { Link } from 'react-router'
import { useNow } from '../lib/api.ts'
import { ago, commas, explorer } from '../lib/format.ts'
import { Losses } from '../parts/Losses.tsx'
import { Marks } from '../parts/Marks.tsx'
import { SwapList } from '../parts/SwapList.tsx'
import { Tx } from '../parts/States.tsx'
import { NoSwaps, about, cents, checkedIn, useSwaps } from '../parts/Week.tsx'
import { AGAIN } from '../words.ts'

/** Real swaps that other people made, and what the price cost them. */
export default function Swaps() {
  const load = useSwaps()
  const { data } = load
  const now = useNow(true, 5_000)
  const ready = data?.current ? data : null
  return (
    <main className="page">
      <section className="lead">
        <div>
          <h1>{ready ? headline(ready) : 'Real swaps, checked'}</h1>
          {ready ? (
            <>
              <p>{commas(checkedIn(ready))} checked in seven days.</p>
              <p className="hint">Read {ago(ready.until!, now)}. Other people's swaps, not ours.</p>
            </>
          ) : (
            <NoSwaps of={load} />
          )}
          <div className="go">
            <Link className="b" to="/account">
              Check your account
            </Link>
            <Link className="b two" to="/fix">
              Fix your next one
            </Link>
          </div>
        </div>
      </section>
      <div className="sheets">
        <section className="sheet">
          <h2>The swap we ran again</h2>
          <p>{about(REAL_LOSS.paid)} EURC at Soroswap, 24 December.</p>
          <dl className="facts">
            <div>
              <dt>Got</dt>
              <dd>
                {cents(REAL_LOSS.got)}
                <small>their minimum was {cents(REAL_LOSS.minimum)}</small>
              </dd>
            </div>
            <div>
              <dt>Worth</dt>
              <dd>{cents(REAL_LOSS.fair)}</dd>
            </div>
            <div>
              <dt>Halley's minimum</dt>
              <dd>
                {cents(halleysMinimum(REAL_LOSS.fair))}
                <small>so Stellar cancels it</small>
              </dd>
            </div>
          </dl>
          <div className="go">
            <Link className="b two" to={`/break/${AGAIN}`}>
              Watch it run again
            </Link>
            <Tx href={explorer.mainnet(REAL_LOSS.tx)}>The real swap</Tx>
            <Tx href={explorer.mainnet(REAL_LOSS.next.tx)}>The trade right after</Tx>
          </div>
        </section>
        <Marks now={now} />
        {ready && ready.worst.length > 0 && <SwapList title="The largest losses" swaps={ready.worst} />}
        {ready && <SwapList title="The newest swaps" swaps={ready.latest} open={0} />}
        {ready && (
          <section className="sheet">
            <details>
              <summary>How we check</summary>
              <p>
                Lost means at least 0.5% and 10 cents below Stellar's own exchange. We take three of its prices around that minute, and use
                the lowest, so a moving price never makes an honest swap look bad.
              </p>
              <p>
                Read: {commas(ready.read)}. Left out: {commas(ready.notChecked.partOfMore)} steps of longer trades, and{' '}
                {commas(ready.notChecked.otherCoins)} in other coins.
              </p>
            </details>
          </section>
        )}
      </div>
      <Losses />
    </main>
  )
}

const headline = ({ lost }: RealSwaps) =>
  lost === 0
    ? 'No real swap lost 0.5% and 10 cents this week'
    : lost === 1
      ? 'One real swap lost money this week'
      : `${lost} real swaps lost money this week`
