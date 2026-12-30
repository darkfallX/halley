import type { KindReplay } from '@orbit/sdk'
import { clock, howLong } from '../lib/format.ts'
import { alarmsOf, amountOf, centsOf, pairOf } from '../lib/pools.ts'

/** Pools of one kind, emptied one after another: what was still there when the first one could have warned the others. */
export function Pools({ kind: { emptied, known, others, off } }: { kind: KindReplay }) {
  const at = (s: number) => clock(s * 1000)
  const [first] = emptied
  if (!first) return null
  return (
    <section className="sheet">
      <h2>One was empty. Five were still full</h2>
      <p>
        The first paid nothing from {at(first.at)} UTC. A watch like ours looks every minute, and says stop after two bad looks. The second
        would have started by {at(known.byOurs)}, {howLong(known.byOursBeforeSecond)} before the next pool was emptied.
      </p>
      <ul className="rows">
        {emptied.map(e => (
          <li key={e.pool}>
            <div>
              <h3>{pairOf(e.name)}</h3>
              <small>
                {at(e.at)}. A dollar brought back {centsOf(e.back.before)} before, {centsOf(e.back.after)} after.
              </small>
            </div>
            <b>
              {amountOf(e, e.left)} {e.at > known.byOurs ? 'still inside then' : 'already gone'}
            </b>
          </li>
        ))}
      </ul>
      <details>
        <summary>What this does not show</summary>
        <ul className="notes">
          <li>It would not have saved the first pool.</li>
          <li>
            It could only have reduced the loss, and only if the pools' owner had listened and acted. That day swaps were switched off from{' '}
            {at(off.from)}, {howLong(off.from - first.at)} after the first pool was emptied.
          </li>
          <li>Halley did not watch these pools that day. This is a replay.</li>
          <li>
            Stopping all pools of the same kind is an idea we had afterwards, so it proves less. It would also have stopped {others.pools}{' '}
            pools that nobody emptied.
          </li>
          <li>{alarmsOf(others)}</li>
        </ul>
      </details>
    </section>
  )
}
