import type { Loss, RuleReplay } from '@orbit/sdk'

/** What a rule was saying at one second. Stretches are in order, so this halves its way there. */
export function sayingAt(rule: RuleReplay, at: number) {
  let [low, high] = [0, rule.stretches.length - 1]
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (rule.stretches[middle]!.from <= at) low = middle
    else high = middle - 1
  }
  return rule.stretches[low] ?? null
}
/** Everything that had been lost by then, in whole base units. */
export const lostBy = (losses: Loss[], at: number) =>
  losses.reduce((sum, l) => (l.at <= at ? { count: sum.count + 1, usdc: sum.usdc + BigInt(l.usdc), xlm: sum.xlm + BigInt(l.xlm) } : sum), {
    count: 0,
    usdc: 0n,
    xlm: 0n,
  })
/** What a dollar would come home as, from the words of the rule that follows it. */
export function homeAs(why: string): string | null {
  const said = /come home as \$([\d.]+)/.exec(why)?.[1]
  const lost = /would lose ([\d.]+)%/.exec(why)?.[1]
  return said ?? (lost ? (1 - Number(lost) / 100).toFixed(4) : null)
}
