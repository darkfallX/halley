import type { PaperLap } from '@orbit/sdk'
import { halley, sentence, useLoad, useNow } from '../lib/api.ts'
import { ago, coins, percent } from '../lib/format.ts'
import { Trouble, Waiting } from '../parts/States.tsx'

const WORDS: Record<PaperLap['state'], string> = {
  healthy: 'Would come home',
  degraded: 'Would come home',
  unsafe_under_policy: 'Would lose too much',
  unavailable: 'Would be refused',
  stale: 'Cannot tell',
  unknown: 'Cannot tell',
}
const tone = (s: PaperLap['state']) => (s === 'healthy' || s === 'degraded' ? 'yes' : s === 'stale' || s === 'unknown' ? 'unsure' : 'no')

/** What it would cost, or why it would stop and where. When we cannot tell, the reason is mostly the same for all, so it is said once. */
function detail({ state, lossBps, why, stoppedAt }: PaperLap) {
  if (lossBps !== null) return lossBps > 0 ? `loses ${percent(lossBps)}` : 'loses nothing'
  return tone(state) === 'no' ? [why, stoppedAt && `at ${stoppedAt}`].filter(Boolean).join(', ') : ''
}
const below = (laps: PaperLap[]) =>
  laps.filter(l => l.why && (l.lossBps !== null || tone(l.state) !== 'no')).map(l => `${l.stoppedAt ?? l.name}: ${l.why}`)

/** What would happen to a real dollar right now. We only ever look. */
export function Mirror() {
  const { data, error, again } = useLoad(halley.mirror, 30_000)
  const now = useNow(true, 5_000)
  const look = data?.latest
  const routes = look ? [...new Map(look.laps.map(l => [l.route, l.name]))] : []
  const amounts = look ? [...new Set(look.laps.map(l => l.amount))] : []
  return (
    <section className="sheet" id="real">
      <h2>What would happen to real dollars</h2>
      <p>
        Every few minutes we follow a dollar through the real network on paper, and four bigger amounts too. We only look. No real money
        moves.
      </p>
      {error && (
        <Trouble again={again}>
          {data ? 'We lost touch, so this may be old. ' : ''}
          {error}
        </Trouble>
      )}
      {!data && !error && <Waiting>Getting the last look</Waiting>}
      {data && !look && <p>No look at the real network yet. The first one takes about a minute.</p>}
      {look && (
        <>
          <p className={data.current ? 'fact' : 'fact alarm'}>
            Looked {ago(look.at, now)}
            {data.current ? '' : ', which is too old to rely on'}
          </p>
          <div className="scrolls">
            <table className="ways">
              <thead>
                <tr>
                  {amounts.map(a => (
                    <th key={a} scope="col">
                      ${coins(a)}
                    </th>
                  ))}
                </tr>
              </thead>
              {routes.map(([route, name]) => (
                <tbody key={route}>
                  <tr>
                    <th scope="rowgroup" colSpan={amounts.length}>
                      {name}
                    </th>
                  </tr>
                  <tr>
                    {amounts.map(a => {
                      const lap = look.laps.find(l => l.route === route && l.amount === a)
                      return (
                        <td key={a} data-of={`$${coins(a)}`}>
                          {lap && (
                            <span className={`mark ${tone(lap.state)}`}>
                              {WORDS[lap.state]}
                              <small>{detail(lap)}</small>
                            </span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                </tbody>
              ))}
            </table>
          </div>
          <ul className="notes">
            {[...new Set(below(look.laps))].map(w => (
              <li key={w}>{sentence(w)}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
