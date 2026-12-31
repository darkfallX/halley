import { type MarkScore, type Marks as Report, lostMoney } from '@orbit/sdk'
import { halley, useLoad } from '../lib/api.ts'
import { ago, commas, day, explorer, percent } from '../lib/format.ts'
import { Trouble, Tx, Waiting } from './States.tsx'
import { about, cents } from './Week.tsx'

/** Halley's own prices, written on Stellar before the swaps that judge them. Good marks and bad ones. */
export function Marks({ now }: { now: number }) {
  const { data, error, again } = useLoad(halley.marks, 30_000)
  return (
    <section className="sheet" id="marks">
      <h2>Our price is on record first</h2>
      <p>Every minute, on Stellar's test network. Nobody can change one afterwards.</p>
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
            {commas(notes)}
            {since && <small>since {day(since)}</small>}
          </dd>
        </div>
        <div>
          <dt>Real swaps marked</dt>
          <dd>
            {commas(all)}
            {!all && <small>about 20 minutes after each one</small>}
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
              <dt>Would have stopped, with {percent(s.limitBps)} allowed</dt>
              <dd>{verdict(s)}</dd>
            </div>
          ))}
        </dl>
      )}
      {old && (
        <details>
          <summary>How the price was before 29 December</summary>
          <p>
            It was only the price outside Stellar, and would have cancelled {old.wronglyRefused} of{' '}
            {commas(old.wronglyRefused + old.rightlyPassed)} fair swaps. Now it is the lower of that and Stellar's own.
          </p>
        </details>
      )}
      {telling.length > 0 && (
        <details>
          <summary>{telling.length === 1 ? 'One swap' : `${Math.min(3, telling.length)} swaps`}, next to our price</summary>
          <ul className="rows">
            {telling.slice(0, 3).map(({ swap: s, saidBps, price }) => (
              <li key={s.tx}>
                <div>
                  <h3>
                    {about(s.paid)} {s.from} to {s.to} at {s.place}
                  </h3>
                  <p>
                    {saidBps === null ? 'No price on record in time.' : `Our price said ${percent(Math.max(0, saidBps))} less.`} It{' '}
                    {lostMoney(s) ? `lost ${percent(s.lossBps)}, ${cents(s.lost)}.` : 'was fair in the end.'}
                  </p>
                </div>
                <div className="go">
                  {price && <Tx href={explorer.testnet(price)}>Our price</Tx>}
                  <Tx href={explorer.mainnet(s.tx)}>The swap</Tx>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Tx href={explorer.account(account)}>Every price, on Stellar</Tx>
    </>
  )
}

function verdict({ rightlyRefused, wronglyRefused, rightlyPassed, missed, kept }: MarkScore) {
  const lost = rightlyRefused + missed
  const fair = wronglyRefused + rightlyPassed
  const losses = lost ? `${rightlyRefused} of ${lost} losses${rightlyRefused ? `, ${cents(kept)}` : ''},` : 'No losses,'
  const many = commas(fair)
  return `${losses} and ${wronglyRefused || 'none'} of ${many} fair swaps`
}
