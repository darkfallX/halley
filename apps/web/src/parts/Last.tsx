import { type Status, whereAndWhy } from '@orbit/sdk'
import { Link } from 'react-router'
import { type Loaded, useNow, useStatus } from '../lib/api.ts'
import { ago } from '../lib/format.ts'

/** What the public dollar is doing, in as few words as possible. We never say "home" when we do not know. */
export function words({ data, error }: Loaded<Status>, now: number): { stopped?: true; before: string; text: string } {
  const last = data?.lastHome && ago(data.lastHome, now)
  if (error) return { before: 'The last dollar?', text: data ? 'We lost the signal' : 'No signal' }
  if (!data) return { before: 'The last dollar?', text: 'Looking' }
  if (data.settingUp) return { before: 'Getting ready', text: `${data.settingUp.done} of ${data.settingUp.of}` }
  if (data.onHold) return { before: 'The dollar is', text: 'on hold' }
  if (data.dollar === 'stopped') {
    const stop = data.lastLap?.report?.stoppedAt
    const place = stop && whereAndWhy(stop).place
    return { stopped: true, before: 'The last dollar', text: place ? `stopped at ${place}` : 'stopped' }
  }
  if (data.dollar === 'travelling') return { before: 'A dollar is', text: 'on its way now' }
  if (data.dollar === 'home') return { before: 'The last dollar came', text: `home ${last}` }
  return last ? { before: 'We have no news. It was last', text: `home ${last}` } : { before: 'No dollar has', text: 'left yet' }
}

export function Last() {
  const { stopped, before, text } = words(useStatus(), useNow(true, 5_000))
  return (
    <Link className={stopped ? 'last alarm' : 'last'} to="/fly">
      {before} <b key={text}>{text}</b>
    </Link>
  )
}
