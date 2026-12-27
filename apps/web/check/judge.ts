/** Everything that a visitor's browser may fetch for the front page, in thousands of bytes. */
export const MOST_KB = 200

/** Says what is wrong with the first pages, or null. A page that never came to life has fetched little, and is not light but broken. */
export function weightFault(visits: { kb?: number }[]): string | null {
  const dead = visits.filter(v => !v.kb).length
  if (dead) return `The front page did not come to life in ${dead} of ${visits.length} visits.`
  const heaviest = Math.max(...visits.map(v => v.kb!))
  return heaviest > MOST_KB ? `The front page fetched ${heaviest} KB. At most ${MOST_KB} are allowed.` : null
}

/** How long the buttons may keep a visitor waiting who can read the page already, in milliseconds. */
export const MOST_WAIT = 1_600

/** Says so if half of the visitors or more waited longer than that. A slow line delays the words as well, so it is not blamed twice. */
export function waitFault(visits: { words: number; ready?: number }[]): string | null {
  const waits = visits.map(v => (v.ready ?? Infinity) - v.words).sort((a, b) => a - b)
  const usual = waits[waits.length >> 1]!
  return usual > MOST_WAIT
    ? `The buttons worked ${(usual / 1_000).toFixed(1)} s after the words. At most ${MOST_WAIT / 1_000} s are allowed.`
    : null
}

/**
 * A browser complains about every 404. Two of them are right: an address that leads nowhere, and a recorded trial, which its page
 * first looks for among the live ones and then finds among the signed files.
 */
export const leadsNowhere = (problem: string) => problem.includes('404') && problem.endsWith('/nowhere')
export const isExpected = (problem: string, trial: string | undefined) =>
  leadsNowhere(problem) || (!!trial && problem.includes('404') && problem.endsWith(`/v1/experiments/${trial}`))
