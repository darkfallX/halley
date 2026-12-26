import type { KindReplay } from '@orbit/sdk'
import { clock, howLong } from '../lib/format.ts'
import { amountOf, centsOf, pairOf } from '../lib/pools.ts'

/** Pools of one kind, emptied one after another: what was still there when the first one could have warned the others. */
export function Pools({ kind: { emptied, known, others, off } }: { kind: KindReplay }) {
  const at = (s: number) => clock(s * 1000)
  const [first] = emptied
  if (!first) return null
  return (
    <section className="sheet">
      <h2>One was empty. Five were still full.</h2>
      <p>
        From {at(first.at)} UTC on, the first pool paid nothing. A watch that looks once a minute, like ours, would have said stop by{' '}
        {at(known.byOurs)}. The second pool was emptied {howLong(known.byOursBeforeSecond)} after that.
      </p>
      <ul className="rows">
        {emptied.map(e => (
          <li key={e.pool}>
            <div>
              <h3>{pairOf(e.name)}</h3>
              <small>
                Emptied at {at(e.at)}. A dollar would have brought back {centsOf(e.back.before)} just before, and {centsOf(e.back.after)}{' '}
                after.
              </small>
            </div>
            <b>
              {amountOf(e, e.left)} {e.at > known.byOurs ? 'still inside then' : 'already gone'}
            </b>
          </li>
        ))}
      </ul>
      <h3>What this does not show</h3>
      <ul className="notes">
        <li>It would not have saved the first pool.</li>
        <li>
          It could only have reduced the loss, and only if the pools' owner had listened and switched them off. That day the switch came at{' '}
          {at(off.from)}, {howLong(off.from - first.at)} after the first pool.
        </li>
        <li>Halley did not watch these pools on that day. It did not exist yet. This is a recording, played back.</li>
        <li>
          Stopping all pools of the same kind is an idea we had afterwards, so it proves less. It would also have stopped {others.pools}{' '}
          pools that nobody emptied. {others.falseAlarms === 0 ? 'None' : others.falseAlarms} of those ran dry in this hour, so{' '}
          {others.falseAlarms === 0 ? 'none' : 'only those'} would have set off a false alarm.
        </li>
      </ul>
    </section>
  )
}
