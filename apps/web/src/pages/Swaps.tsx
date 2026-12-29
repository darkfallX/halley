import { REAL_LOSS, type RealSwaps, halleysMinimum } from '@orbit/sdk'
import { Link } from 'react-router'
import { useNow } from '../lib/api.ts'
import { ago, explorer } from '../lib/format.ts'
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
          <h1>{ready ? headline(ready) : 'Real swaps, checked.'}</h1>
          {ready ? (
            <>
              <p>
                Out of {checkedIn(ready).toLocaleString('en-US')} that we could check in the last seven days. Lost means 0.5% or more below
                what the same money was worth on Stellar's own exchange.
              </p>
              <p className="hint">Read {ago(ready.until!, now)}. These swaps are not ours, and we send nothing.</p>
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
          <h2>The one we ran again</h2>
          <p>
            On 24 December, {about(REAL_LOSS.paid)} digital euros brought {cents(REAL_LOSS.got)} at Soroswap. They were worth{' '}
            {cents(REAL_LOSS.fair)}. In the same few seconds, somebody else bought most of those euros and sold them for{' '}
            {cents(`${BigInt(REAL_LOSS.next.got) - BigInt(REAL_LOSS.next.paid)}`)} more.
          </p>
          <dl className="calls">
            <div>
              <dt>{cents(REAL_LOSS.minimum)}</dt>
              <dd>The least the payer said they would take. The swap passed it.</dd>
            </div>
            <div>
              <dt>{cents(halleysMinimum(REAL_LOSS.fair))}</dt>
              <dd>The least Halley would have asked for. Stellar would have cancelled the swap.</dd>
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
        {ready && <SwapList title="The newest swaps" swaps={ready.latest} />}
        {ready && (
          <section className="sheet">
            <h2>How we check</h2>
            <p>
              We read {ready.read.toLocaleString('en-US')} swaps on {ready.places.map(p => p.place).join(' and ')} from Stellar's own
              records. We leave out {ready.notChecked.partOfMore.toLocaleString('en-US')} that were steps of a longer trade, and{' '}
              {ready.notChecked.otherCoins.toLocaleString('en-US')} of coins that we do not follow.
            </p>
            <p>
              For the others we take three prices around that minute from Stellar's own exchange, and use the lowest. So a price that was
              just moving never makes an honest swap look bad.
            </p>
          </section>
        )}
      </div>
      <Losses />
    </main>
  )
}

const headline = ({ lost }: RealSwaps) =>
  lost === 0
    ? 'No real swap lost 0.5% this week.'
    : lost === 1
      ? 'One real swap lost money this week.'
      : `${lost} real swaps lost money this week.`
