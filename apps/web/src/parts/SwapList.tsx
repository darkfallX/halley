import { type AccountSwap, lostMoney } from '@orbit/sdk'
import { explorer, percent } from '../lib/format.ts'
import { Tx } from './States.tsx'
import { about, cents } from './Week.tsx'

/** So many are open. The others wait for a press. */
const FIRST = 3

const Rows = ({ of }: { of: AccountSwap[] }) => (
  <ul className="rows">
    {of.map(s => (
      <li key={s.tx}>
        <div>
          <h3 className={lostMoney(s) ? 'alarm' : undefined}>
            {lostMoney(s) ? `${cents(s.lost)} less, ${percent(s.lossBps)}` : 'A fair price'}
          </h3>
          <p>
            {about(s.paid)} {s.from} brought {about(s.got)} {s.to} at {s.place}
            {lostMoney(s) && `. It was worth ${about(s.fair)}`}
            {lostMoney(s) && s.minimum && `, and their minimum was ${about(s.minimum)}`}.
          </p>
          <small>{s.at.slice(0, 16).replace('T', ', ')} UTC</small>
        </div>
        <Tx href={explorer.mainnet(s.tx)}>On Stellar</Tx>
      </li>
    ))}
  </ul>
)

/** Real swaps, each next to what the same money was worth. */
export function SwapList({ title, swaps }: { title: string; swaps: AccountSwap[] }) {
  return (
    <section className="sheet">
      <h2>{title}</h2>
      <Rows of={swaps.slice(0, FIRST)} />
      {swaps.length > FIRST && (
        <details>
          <summary>
            {swaps.length - FIRST} more <span>open the list</span>
          </summary>
          <Rows of={swaps.slice(FIRST)} />
        </details>
      )}
    </section>
  )
}
