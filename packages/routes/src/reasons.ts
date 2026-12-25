import { Refused } from '@orbit/stellar'

/** Why our contracts say no, in plain words. The numbers are in contracts/orbit-types. */
export const REASONS_GUARD: Record<number, string> = {
  1: 'the permission has run out',
  2: 'this order was already used',
  5: 'this route is paused',
  7: 'that is not an amount',
  8: 'more than is allowed at once',
  9: 'the budget is used up',
  10: 'nobody approved this place',
  11: 'this place runs different code now',
  12: 'not enough fresh prices',
  13: 'the prices disagree',
  14: 'it would lose too much',
  16: 'less arrived than was promised',
  19: 'not allowed',
  21: 'no lap has been reported',
  22: 'the last lap is too old',
  23: 'the dollar did not come home',
  24: 'larger than the last lap covered',
}

/** The code that one of our contracts refused with, from what it answered. 0 if it did not refuse. */
export const codeIn = (answer: unknown) => (Array.isArray(answer) && answer[0] === 'Refused' ? Number(answer[1]) : 0)

/** By the time our guard was asked, our order or our prices were too old to judge by. A slow connection does that. */
const TOO_LATE: Record<number, string> = {
  1: 'our order reached our guard too late',
  12: 'our own prices were too old by the time our guard was asked',
}
export const tooLate = (code: number): string | null => TOO_LATE[code] ?? null

/** What our guard's "no" means, if it was our guard that said it. One that came too late says nothing about the place. */
export function guardSaid(error: unknown, guard: string): { why: string; tooLate: boolean } | null {
  if (!(error instanceof Refused) || !error.code || (error.by ?? guard) !== guard) return null
  const late = tooLate(error.code)
  const why = late ?? REASONS_GUARD[error.code]
  return why ? { why, tooLate: late !== null } : null
}

/** Our guard's "no" is an answer like any other here. Only one that came too late stays an error, so that it can be asked again. */
export const unlessTooLate = (guard: string, asked: Promise<unknown>) =>
  asked.catch((error: unknown) => {
    if (guardSaid(error, guard)?.tooLate !== false) throw error
  })

const TRIES = 3
/** Starts over when all our guard says is that we were too slow, up to three times. Work that fails must leave nothing behind. */
export async function untilInTime<T>(guard: string, work: (first: boolean) => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++)
    try {
      return await work(tries === 1)
    } catch (error) {
      if (tries === TRIES || !guardSaid(error, guard)?.tooLate) throw error
    }
}
