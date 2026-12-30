import type { AccountSwaps } from '@orbit/sdk'
import { commas, day } from '../lib/format.ts'
import { about } from './Week.tsx'

/** What the swaps of one account lost, as one large answer. */
export function Says({ seen, children }: { seen: AccountSwaps; children?: string | false }) {
  const { lost, checked, lostInAll } = seen
  return (
    <div className={`answer ${lost ? 'wait' : checked ? 'go' : 'quiet'}`} role="status">
      <strong>{lost ? `$${about(lostInAll)}` : checked ? 'Fair prices.' : 'No answer.'}</strong>
      <p>{verdict(seen)}</p>
      {children && <small>{children}</small>}
    </div>
  )
}

function verdict({ checked, lost, notChecked, since, stopped }: AccountSwaps) {
  const when = stopped === 'much' ? `since ${day(since)}` : 'in the last 90 days'
  const many = (n: number) => `${commas(n)} swap${n === 1 ? '' : 's'}`
  if (lost) return `lost on ${commas(lost)} of ${many(checked)} ${when}. Each got 0.5% or more too little.`
  if (checked) return checked === 1 ? `Its one swap ${when} was fine.` : `None of its ${many(checked)} ${when} lost 0.5% or more.`
  if (notChecked.notFollowed) return `Its ${many(notChecked.notFollowed)} ${when} went through coins that we do not follow.`
  if (notChecked.noPrice) return `There was no price to hold its ${many(notChecked.noPrice)} ${when} against.`
  return `This account swapped nothing ${when}.`
}
