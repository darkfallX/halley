import { BPS, mulDivCeil } from '@orbit/domain'
import type { Stable } from './facts.ts'

/** What a pool for coins of equal worth pays for this amount: the formula Curve published as StableSwap, rounded as these pools round it. */
export function pays(p: Pick<Stable, 'books' | 'decimals' | 'fee' | 'a'>, from: number, to: number, amount: bigint): bigint {
  // Coins count their units differently, so all are brought to the finest one first.
  const finest = Math.max(...p.decimals)
  const size = p.decimals.map(d => 10n ** BigInt(finest - d))
  const held = p.books.map((b, i) => BigInt(b) * size[i]!)
  // With nothing of a coin there is no price, and the formula would divide by zero.
  if (held.includes(0n)) return 0n
  const k = BigInt(p.a) * BigInt(held.length)
  const added = (amount - mulDivCeil(amount, BigInt(p.fee), BPS)) * size[from]!
  const stays = mustStay(held.with(from, held[from]! + added), to, together(held, k), k)
  const out = (held[to]! - stays - 1n) / size[to]!
  return out > 0n ? out : 0n
}

/** Can a whole coin of some other kind still bring any of this one? */
export const canPay = (p: Stable, to: number) =>
  p.coins.some((_, from) => from !== to && pays(p, from, to, 10n ** BigInt(p.decimals[from]!)) > 0n)

/** What the coins count as together. */
function together(held: bigint[], k: bigint): bigint {
  const [n, sum] = [BigInt(held.length), held.reduce((a, b) => a + b)]
  return settle(sum, all => {
    const p = held.reduce((p, h) => (p * all) / (h * n), all)
    return ((k * sum + p * n) * all) / ((k - 1n) * all + (n + 1n) * p)
  })
}
/** How much of one coin has to stay, so that they still count as much together. */
function mustStay(held: bigint[], to: number, all: bigint, k: bigint): bigint {
  const [n, others] = [BigInt(held.length), held.filter((_, i) => i !== to)]
  const c = (others.reduce((c, h) => (c * all) / (h * n), all) * all) / (k * n)
  const b = others.reduce((a, b) => a + b) + all / k
  return settle(all, y => (y * y + c) / (2n * y + b - all))
}
/** Both are found in steps, each closer than the last, until a step changes no more than one unit. */
function settle(x: bigint, step: (x: bigint) => bigint): bigint {
  for (let tries = 0; tries < 255; tries++) {
    const before = x
    x = step(before)
    if (x - before <= 1n && before - x <= 1n) break
  }
  return x
}
