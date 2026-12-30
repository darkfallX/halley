import chosen from '../../../../datasets/thirty-swaps.json'
import again from '../../../../evidence/swaps/thirty.json'
import { day, explorer } from '../lib/format.ts'
import { Tx } from './States.tsx'
import { about } from './Week.tsx'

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
    <p>Other people made them at Soroswap in one week. We ran them again with the same amounts, in test money.</p>
    <dl className="facts">
      <div>
        <dt>Had lost money</dt>
        <dd>
          {cancelled.length} of {lost.length}
          <small>cancelled by Stellar, $39.51 of the $40.94.</small>
        </dd>
      </div>
      <div>
        <dt>Had been fair</dt>
        <dd>
          {fair.filter(r => r.now.ended === 'paid').length} of {fair.length}
          <small>went through, and paid the same.</small>
        </dd>
      </div>
    </dl>
    <p>
      The other three lost $1.43 together. Stopping them too would turn away 41 fair swaps that week, not 5. Fourteen of the losses came
      from one account. <Tx href="https://github.com/darkfallX/halley/blob/main/docs/proof.md#who-lost-and-where">Who lost, and where</Tx>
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
