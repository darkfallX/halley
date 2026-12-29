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

/** Thirty real swaps, run again with the fix in them. Every number is counted from the kept transactions. */
export const Thirty = () => (
  <section className="sheet" id="thirty">
    <h2>We tried it on {ROWS.length} real swaps</h2>
    <p>
      Other people made them at Soroswap, from 22 to 29 December. We ran them again on Stellar's test network with test money: the same
      code, the same amounts in the pool, and the raised minimum.
    </p>
    <dl className="facts">
      <div>
        <dt>Had lost money</dt>
        <dd>
          {lost.filter(r => r.raised.ended === 'cancelled').length} of {lost.length}
          <small>cancelled by Stellar. The money stayed.</small>
        </dd>
      </div>
      <div>
        <dt>Had been fair</dt>
        <dd>
          {fair.filter(r => r.raised.ended === 'paid').length} of {fair.length}
          <small>went through, and paid the same to the last digit.</small>
        </dd>
      </div>
    </dl>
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
                {r.lost
                  ? `It got ${about(r.got)}. With at least ${about(r.least)} asked for, it was cancelled.`
                  : `It got ${about(r.got)}, and at least ${about(r.least)} was asked for. It went through.`}
              </p>
            </div>
            <div className="go">
              <Tx href={explorer.mainnet(r.real)}>The real one</Tx>
              <Tx href={explorer.testnet(r.raised.tx)}>Run again</Tx>
            </div>
          </li>
        ))}
      </ul>
    </details>
  </section>
)
