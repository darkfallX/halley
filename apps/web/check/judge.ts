/** Everything that a visitor's browser may fetch before the dollar flies, in thousands of bytes. */
export const MOST_KB = 600

/** Says what is wrong with the first flights, or null. A sky that never flew has fetched nothing, and that is not light but broken. */
export function flightFault(visits: { kb?: number }[]): string | null {
  const still = visits.filter(v => !v.kb).length
  if (still) return `The dollar did not fly in ${still} of ${visits.length} visits.`
  const heaviest = Math.max(...visits.map(v => v.kb!))
  return heaviest > MOST_KB ? `Before the first flight, ${heaviest} KB were fetched. At most ${MOST_KB} are allowed.` : null
}

/**
 * A browser complains about every 404. Two of them are right: an address that leads nowhere, and a recorded trial, which its page
 * first looks for among the live ones and then finds among the signed files.
 */
export const leadsNowhere = (problem: string) => problem.includes('404') && problem.endsWith('/nowhere')
export const isExpected = (problem: string, trial: string | undefined) =>
  leadsNowhere(problem) || (!!trial && problem.includes('404') && problem.endsWith(`/v1/experiments/${trial}`))
