import chosen from '../../../../datasets/thirty-swaps.json'
import again from '../../../../evidence/swaps/thirty.json'
import { Link } from 'react-router'
import { explorer } from '../lib/format.ts'
import { Tx } from './States.tsx'
import { about, day } from './Week.tsx'

const ROWS = chosen.swaps.flatMap(s => {
  const mine = again.swaps.find(a => a.real === s.tx)
  return mine ? [{ ...s, ...mine }] : []
})
const lost = ROWS.filter(r => r.lost)
const fair = ROWS.filter(r => !r.lost)
const cancelled = lost.filter(r => r.now.ended === 'cancelled')

/** Thirty real swaps, run again with the fix in them. Every number is counted from the kept transactions. */
export const Thirty = () => (
  <section className="sheet" id="thirty">
    <h2>We tried it on {ROWS.length} real swaps</h2>
    <p>
      Other people made them at Soroswap, from 22 to 29 December. We ran them again on Stellar's test network with test money: the same
      code, the same amounts in the pool, and the minimum that Halley sets today.
    </p>
    <dl className="facts">
      <div>
        <dt>Had lost money</dt>
        <dd>
          {cancelled.length} of {lost.length}
          <small>cancelled by Stellar. They were $39.51 of the $40.94 that was lost.</small>
        </dd>
      </div>
      <div>
        <dt>Had been fair</dt>
        <dd>
          {fair.filter(r => r.now.ended === 'paid').length} of {fair.length}
          <small>went through, and paid the same to the last digit.</small>
        </dd>
      </div>
    </dl>
    <p>
      The other three lost $1.43 together. A stricter price stops them too, but it would have turned away 41 fair swaps that week, not 5.
    </p>
    <p>
      The {lost.length} are every loss of ten cents or more that week, and 14 of them came from one account. The {fair.length} fair ones
      have the lowest transaction numbers, so nobody could choose them. When a price is moving, a fair swap can be cancelled too.{' '}
      <Link className="tx" to="/swaps#marks">
        We count that in the open
      </Link>
    </p>
    <details>
      <summary>
        All {ROWS.length} swaps <span>open the list</span>
      </summary>
      <ul className="rows">
        {ROWS.map(r => (
          <li key={r.real}>
            <div>
              <h3 className={r.lost ? 'alarm' : undefined}>
                {about(r.paid)} {r.from} to {r.to}, {day(r.at)}
              </h3>
              <p>
                It got {about(r.got)}. With at least {Number(r.now.least).toFixed(2)} asked for,{' '}
                {r.now.ended === 'cancelled' ? 'it was cancelled.' : 'it went through.'}
              </p>
            </div>
            <div className="go">
              <Tx href={explorer.mainnet(r.real)}>The real one</Tx>
              <Tx href={explorer.testnet(r.now.tx)}>Run again</Tx>
            </div>
          </li>
        ))}
      </ul>
    </details>
  </section>
)
