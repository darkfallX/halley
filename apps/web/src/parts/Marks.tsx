import type { MarkScore, Marks as Report } from '@orbit/sdk'
import { halley, useLoad } from '../lib/api.ts'
import { ago, explorer, percent } from '../lib/format.ts'
import { Trouble, Tx, Waiting } from './States.tsx'
import { about, cents, day } from './Week.tsx'

/** Halley's own prices, written on Stellar before the swaps that judge them. Good marks and bad ones. */
export function Marks({ now }: { now: number }) {
  const { data, error, again } = useLoad(halley.marks, 30_000)
  return (
    <section className="sheet" id="marks">
      <h2>Our price is on record first</h2>
      <p>
        Every minute, Halley writes its price on Stellar's test network. When a real swap comes after it, that price marks it: would we have
        cancelled it, and did it lose? Nobody can change a price afterwards. Neither can we.
      </p>
      {!data && error && <Trouble again={again}>{error}</Trouble>}
      {!data && !error && <Waiting>Reading the record</Waiting>}
      {data && <Record of={data} now={now} />}
    </section>
  )
}

function Record({ of: { account, since, notes, newest, scores, before, telling }, now }: { of: Report; now: number }) {
  const judged = scores[0]?.judged ?? 0
  const all = judged + (before?.[0]?.judged ?? 0)
  const old = before?.[0]
  return (
    <>
      <dl className="facts">
        <div>
          <dt>Prices written</dt>
          <dd>
            {notes.toLocaleString('en-US')}
            {since && <small>since {day(since)}</small>}
          </dd>
        </div>
        <div>
          <dt>Real swaps marked</dt>
          <dd>
            {all.toLocaleString('en-US')}
            {!all && <small>A swap is marked about 20 minutes after it is made.</small>}
          </dd>
        </div>
        {newest && (
          <div>
            <dt>Newest price</dt>
            <dd>
              {ago(newest.at, now)}
              <small>
                <Tx href={explorer.testnet(newest.tx)}>See it on Stellar</Tx>
              </small>
            </dd>
          </div>
        )}
      </dl>
      {judged > 0 && (
        <dl className="calls">
          {scores.map(s => (
            <div key={s.limitBps}>
              <dt>With {percent(s.limitBps)} to lose at most</dt>
              <dd>{verdict(s)}</dd>
            </div>
          ))}
        </dl>
      )}
      {old && (
        <p>
          Until 29 December we used only the price outside Stellar. With {percent(old.limitBps)} to lose at most, it would have cancelled{' '}
          {old.wronglyRefused} of {(old.wronglyRefused + old.rightlyPassed).toLocaleString('en-US')} fair ones. A coin can be a little
          cheaper on Stellar. So now we also look at what Stellar's own exchange just paid, and take the lower of the two.
        </p>
      )}
      {telling.length > 0 && (
        <ul className="rows">
          {telling.slice(0, 5).map(({ swap: s, saidBps, price }) => (
            <li key={s.tx}>
              <div>
                <h3>
                  {about(s.paid)} {s.from} to {s.to} at {s.place}
                </h3>
                <p>
                  {saidBps === null ? 'We had no price on record in time.' : `Our price said ${percent(Math.max(0, saidBps))} less.`} It{' '}
                  {s.lossBps >= 50 ? `lost ${percent(s.lossBps)}, ${cents(s.lost)}.` : 'was a fair price in the end.'}
                </p>
              </div>
              <div className="go">
                {price && <Tx href={explorer.testnet(price)}>Our price</Tx>}
                <Tx href={explorer.mainnet(s.tx)}>The swap</Tx>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Tx href={explorer.account(account)}>Every price, on Stellar</Tx>
    </>
  )
}

function verdict({ rightlyRefused, wronglyRefused, rightlyPassed, missed, kept }: MarkScore) {
  const lost = rightlyRefused + missed
  const fair = wronglyRefused + rightlyPassed
  const losses = lost
    ? `Would have cancelled ${rightlyRefused} of ${lost} that lost money${rightlyRefused ? `, and kept ${cents(kept)}` : ''}.`
    : 'None of them lost money.'
  const many = fair.toLocaleString('en-US')
  return `${losses} Would have cancelled ${wronglyRefused ? `${wronglyRefused} of ${many} fair ones too` : `none of the ${many} fair ones`}.`
}
