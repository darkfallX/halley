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
            <table>
              <thead>
                <tr>
                  <th>Way round</th>
                  {amounts.map(a => (
                    <th key={a}>${coins(a)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {routes.map(([route, name]) => (
                  <tr key={route}>
                    <th scope="row">{name}</th>
                    {amounts.map(a => {
                      const lap = look.laps.find(l => l.route === route && l.amount === a)
                      return (
                        <td key={a} data-of={`$${coins(a)}`}>
                          {lap ? (
                            <span className={`mark ${tone(lap.state)}`}>
                              {WORDS[lap.state]}
                              <small>
                                {lap.lossBps !== null ? (lap.lossBps > 0 ? `loses ${percent(lap.lossBps)}` : 'loses nothing') : ''}
                              </small>
                            </span>
                          ) : (
                            ''
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="notes">
            {[...new Set(look.laps.filter(l => l.why).map(l => `${l.stoppedAt ?? l.name}: ${l.why}`))].map(w => (
              <li key={w}>{sentence(w)}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
