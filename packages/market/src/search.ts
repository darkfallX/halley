export type Verdict = 'pass' | 'fail' | 'unknown'
export type Found<T> = {
  /** Everything tried, smallest amount first. */
  points: (T & { amount: bigint; verdict: Verdict })[]
  /** Unbroken runs of passing amounts. There can be more than one. */
  passing: { from: bigint; to: bigint }[]
  largestPassing: bigint | null
  /** The smallest amount above that which failed. Null if nothing larger failed. */
  firstFailing: bigint | null
  /** True if something above the largest passing amount could not be checked. */
  unsure: boolean
  probes: number
}

/**
 * Tries a spread of amounts, then closes in on every place where the answer changes.
 * It never assumes there is only one such place.
 */
export async function findLimit<T extends { verdict: Verdict }>(o: {
  probe: (amount: bigint) => Promise<T>
  grid: bigint[]
  /** Stop once a pass and a fail are this close. */
  closeEnough: (pass: bigint, fail: bigint) => boolean
  maxProbes: number
  /** Amounts tried at once inside a gap. */
  width?: number
  /** Near the edge, rounding can make neighbouring amounts pass, fail and pass again. This many more are tried one by one. */
  edge?: number
}): Promise<Found<T>> {
  const points = new Map<bigint, T>()
  const room = () => o.maxProbes - points.size
  const tryAll = async (amounts: bigint[]) => {
    const fresh = [...new Set(amounts)].filter(a => a > 0n && !points.has(a)).slice(0, Math.max(0, room()))
    const answers = await Promise.all(fresh.map(o.probe))
    fresh.forEach((a, i) => points.set(a, answers[i]!))
    return fresh.length
  }
  const sorted = () => [...points].map(([amount, p]) => ({ ...p, amount })).sort((a, b) => (a.amount < b.amount ? -1 : 1))
  await tryAll(o.grid)
  const width = BigInt(o.width ?? 1)
  for (;;) {
    const all = sorted()
    const next = all.flatMap((low, i) => {
      const high = all[i + 1]
      if (!high || low.verdict === high.verdict || low.verdict === 'unknown' || high.verdict === 'unknown') return []
      const [pass, fail] = low.verdict === 'pass' ? [low.amount, high.amount] : [high.amount, low.amount]
      if (high.amount - low.amount <= 1n || o.closeEnough(pass, fail)) return []
      return Array.from(
        { length: Number(width) },
        (_, k) => low.amount + ((high.amount - low.amount) * BigInt(k + 1)) / (width + 1n),
      ).filter(a => a > low.amount && a < high.amount)
    })
    if (!next.length || !(await tryAll(next))) break
  }
  if (o.edge) {
    const top = sorted().findLast(p => p.verdict === 'pass')?.amount
    const above = top !== undefined && sorted().some(p => p.amount > top)
    if (above) await tryAll(Array.from({ length: o.edge }, (_, i) => top + BigInt(i + 1)))
  }
  const all = sorted()
  const passing: { from: bigint; to: bigint }[] = []
  all.forEach((p, i) => {
    if (p.verdict !== 'pass') return
    if (all[i - 1]?.verdict === 'pass') passing.at(-1)!.to = p.amount
    else passing.push({ from: p.amount, to: p.amount })
  })
  const largestPassing = passing.at(-1)?.to ?? null
  const above = all.filter(p => largestPassing === null || p.amount > largestPassing)
  return {
    points: all,
    passing,
    largestPassing,
    firstFailing: above.find(p => p.verdict === 'fail')?.amount ?? null,
    unsure: above.some(p => p.verdict === 'unknown'),
    probes: points.size,
  }
}
