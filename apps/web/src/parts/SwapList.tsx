import { type AccountSwap, lostMoney } from '@orbit/sdk'
import { explorer, percent } from '../lib/format.ts'
import { Became, Tx } from './States.tsx'
import { about, cents } from './Week.tsx'

/** So many are open. The others wait for a press. */
const FIRST = 2

const Rows = ({ of }: { of: AccountSwap[] }) => (
  <ul className="rows">
    {of.map(s => (
      <li key={s.tx}>
        <div>
          <h3 className={lostMoney(s) ? 'alarm' : undefined}>
            {lostMoney(s) ? `${cents(s.lost)} less, ${percent(s.lossBps)}` : 'A fair price'}
          </h3>
          <p>
            {about(s.paid)} {s.from} <Became /> {about(s.got)} {s.to} at {s.place}
          </p>
          <small>
            {lostMoney(s) && `Worth ${about(s.fair)}. ${s.minimum ? `Their minimum was ${about(s.minimum)}. ` : ''}`}
            {s.at.slice(0, 16).replace('T', ', ')} UTC
          </small>
        </div>
        <Tx href={explorer.mainnet(s.tx)}>On Stellar</Tx>
      </li>
    ))}
  </ul>
)

/** Real swaps, each next to what the same money was worth. */
export function SwapList({ title, swaps, open = FIRST }: { title: string; swaps: AccountSwap[]; open?: number }) {
  return (
    <section className="sheet">
      <h2>{title}</h2>
      {open > 0 && <Rows of={swaps.slice(0, open)} />}
      {swaps.length > open && (
        <details>
          <summary>
            {open ? `${swaps.length - open} more` : `The last ${swaps.length}`} <span>open the list</span>
          </summary>
          <Rows of={swaps.slice(open)} />
        </details>
      )}
    </section>
  )
}
