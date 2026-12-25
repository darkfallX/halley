import { type KeyObject, sign } from 'node:crypto'
import { digest } from '@orbit/domain'
import type { Fault } from '@orbit/routes'
import type { Stopped } from './flight.ts'

/** What Halley says about one round. `fine` means that the dollar came home twice after somebody had changed something, or nothing. */
export type Answer = {
  round: string
  verdict: 'stopped' | 'fine' | 'unsure'
  place: string | null
  fault: Fault | null
  /** For a pool that cheats: how much less it paid, in hundredths of a percent. */
  short: number | null
  says: string
  /** The refused trip, which anyone can look up. */
  trip: { hash: string; ledger: number; code: number | null } | null
  at: string
}
export type SignedAnswer = { answer: Answer; digest: string; signature: string }

export const FINE = 'Nothing is wrong. The dollar went round twice more and came home.'

export function answerFrom(round: string, end: Stopped | { laps: number }, at: string): Answer {
  if (!('finding' in end)) return { round, verdict: 'fine', place: null, fault: null, short: null, says: FINE, trip: null, at }
  const { finding, trip, code } = end
  return {
    round,
    verdict: finding.place ? 'stopped' : 'unsure',
    place: finding.place,
    fault: finding.fault,
    short: finding.short ?? null,
    says: finding.says,
    trip: trip && { ...trip, code },
    at,
  }
}

/** Signed before we look at what the visitor sent. The fingerprint goes on Stellar, so the answer cannot change afterwards. */
export function seal(answer: Answer, key: KeyObject): SignedAnswer {
  const fingerprint = digest('answer', answer)
  return { answer, digest: fingerprint, signature: sign(null, Buffer.from(fingerprint), key).toString('base64') }
}
