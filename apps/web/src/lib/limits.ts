import type { CapacityCandidate, CapacityReport, MaySend } from '@orbit/sdk'

export type Fit = {
  /** `fits`: it was tried, or a single formula covers it. `between`: two tries around it agree, but nobody tried this amount. */
  answer: 'fits' | 'does not fit' | 'between' | 'cannot tell'
  through: CapacityCandidate | null
}

/** What an answer we already hold says about another amount, without asking again. */
export function fit(report: CapacityReport, atoms: bigint): Fit {
  let maybe: CapacityCandidate | null = null
  let unsure = report.candidates.length === 0
  for (const c of report.candidates) {
    const point = c.points.find(p => BigInt(p.amount) === atoms)
    if (point?.verdict === 'pass') return { answer: 'fits', through: c }
    const inside = c.passing.some(p => atoms >= BigInt(p.from) && atoms <= BigInt(p.to))
    if (inside && c.certainty === 'exact') return { answer: 'fits', through: c }
    if (inside) maybe ??= c
    // Above everything we tried, or beside answers that never came, we know nothing.
    const tried = c.points.map(p => BigInt(p.amount))
    const top = tried.reduce((a, b) => (a > b ? a : b), 0n)
    const failed = c.firstFailing !== null && atoms >= BigInt(c.firstFailing)
    if (point?.verdict === 'unknown' || (!inside && !failed && point?.verdict !== 'fail' && (atoms > top || c.certainty === 'incomplete')))
      unsure = true
  }
  if (maybe) return { answer: 'between', through: maybe }
  return { answer: unsure ? 'cannot tell' : 'does not fit', through: null }
}

/** The percent that a payer may lose, from a link. What we use when nobody says is the server's own default. */
export const lossOf = (text: string | null) => (text && /^[0-3](\.\d{1,2})?$/.test(text) && +text > 0 && +text <= 3 ? +text : 0.5)

/** What an answer says about the question on the page now. It says nothing about another question, and a "go" does not last. */
export function standing(
  said: MaySend | null,
  { from, to, amount, maxLoss }: { from: string; to: string; amount: string; maxLoss: number },
  now: number,
): MaySend['answer'] | 'too old' | null {
  const about = said?.question
  if (!about || about.from !== from || about.to !== to || Number(about.amount) !== Number(amount) || about.maxLoss !== maxLoss) return null
  return said.answer === 'go' && !(now < Date.parse(said.validUntil)) ? 'too old' : said.answer
}

/**
 * Does the coin go through the ring, stop at it, or neither? For real money only an answer to this very question counts. How
 * much could go says nothing about an open problem, or about a dollar that is no dollar.
 */
export function ringOf(real: boolean, may: ReturnType<typeof standing>, seen: Fit | null): 'through' | 'stopped' | 'neither' {
  if (real) return may === 'go' ? 'through' : may === 'wait' ? 'stopped' : 'neither'
  return seen?.answer === 'fits' || seen?.answer === 'between' ? 'through' : seen?.answer === 'does not fit' ? 'stopped' : 'neither'
}

/** The most that a place takes, in base units. "Nothing" is only for a place that said no, not for one that we could not read. */
export const mostOf = ({ largestPassing, certainty }: Pick<CapacityCandidate, 'largestPassing' | 'certainty'>) =>
  largestPassing ?? (certainty === 'incomplete' ? 'cannot tell' : 'nothing')

/** The place that takes the most. */
export function roomiest(report: CapacityReport): CapacityCandidate | null {
  return report.candidates.reduce<CapacityCandidate | null>(
    (best, c) => (c.largestPassing && (!best || BigInt(c.largestPassing) > BigInt(best.largestPassing!)) ? c : best),
    null,
  )
}

/** How big to draw the coin: it just touches the ring at the limit, and grows slowly, as an amount spans six zeros. */
export function coinSize(atoms: bigint, limit: bigint | null): number {
  const amount = Math.max(1, Number(atoms))
  const share = limit ? amount / Number(limit) : amount / 1e13
  return share <= 1 ? Math.max(0.35, 1.62 * share ** 0.17) : Math.min(2.4, 1.95 + 0.25 * Math.log10(share))
}
