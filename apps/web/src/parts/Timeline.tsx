import type { Moment } from '@orbit/sdk'
import { clock, explorer } from '../lib/format.ts'
import { Tx } from './States.tsx'

const WHO: Record<Moment['who'], string> = {
  lab: 'Setting up',
  control: 'Healthy copy',
  careless: 'With a limit only',
  halley: 'With Halley',
}

/** Everything that happened, newest first while it is still going on. */
export function Timeline({ moments, live }: { moments: Moment[]; live: boolean }) {
  const list = live ? moments.toReversed() : moments
  return (
    <ol className="timeline">
      {list.map((m, i) => (
        <li key={`${m.at}${i}`} className={m.what === 'fault' ? 'fault' : undefined}>
          <time dateTime={m.at}>{clock(m.at)}</time>
          <div>
            <small>{m.what === 'fault' ? 'Broken on purpose' : m.what === 'restore' ? 'Mended' : WHO[m.who]}</small>
            <p>
              {m.text}. {m.hash && <Tx href={explorer.testnet(m.hash)}>See it</Tx>}
            </p>
          </div>
        </li>
      ))}
    </ol>
  )
}
