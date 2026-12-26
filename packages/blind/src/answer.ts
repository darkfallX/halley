import { type KeyObject, sign } from 'node:crypto'
import { digest } from '@orbit/domain'
import type { RoundAnswer, SignedAnswer } from '@orbit/sdk'
import type { Stopped } from './flight.ts'

export const FINE = 'Nothing is wrong. The dollar went round twice more and came home.'

export function answerFrom(round: string, end: Stopped | { laps: number }, at: string): RoundAnswer {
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
export function seal(answer: RoundAnswer, key: KeyObject): SignedAnswer {
  const fingerprint = digest('answer', answer)
  return { answer, digest: fingerprint, signature: sign(null, Buffer.from(fingerprint), key).toString('base64') }
}
