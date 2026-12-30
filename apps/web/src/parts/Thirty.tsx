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
    <h2>{ROWS.length} real swaps, run again</h2>
    <p>Other people's, from one week at Soroswap. Same amounts, test money.</p>
    <dl className="facts">
      <div>
        <dt>Had lost money</dt>
        <dd>
          {cancelled.length} of {lost.length}
          <small>cancelled, $39.51 of $40.94</small>
        </dd>
      </div>
      <div>
        <dt>Had been fair</dt>
        <dd>
          {fair.filter(r => r.now.ended === 'paid').length} of {fair.length}
          <small>went through</small>
        </dd>
      </div>
    </dl>
    <details>
      <summary>What it missed</summary>
      <p>
        Three losses, $1.43 together. Stopping them too would turn away 41 fair swaps that week, not 5. Fourteen of the 15 losses came from
        one account. <Tx href="https://github.com/darkfallX/halley/blob/main/docs/proof.md#who-lost-and-where">Who lost, and where</Tx>
      </p>
    </details>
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
                Got {about(r.got)}. Asked for {Number(r.now.least).toFixed(2)}, it{' '}
                {r.now.ended === 'cancelled' ? 'was cancelled.' : 'went through.'}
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
