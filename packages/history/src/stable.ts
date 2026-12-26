import { BPS, mulDivCeil } from '@orbit/domain'
import type { Stable } from './facts.ts'

/** All pools of this kind run the same code. This is its fingerprint. */
export const STABLE_CODE = '22dff7242d2bc0ea4a4727b4b2cac33b188304d5945740ad24d8a33a5d22741e'

export type Asked = { id: string; name: string; way: [from: number, to: number]; dollar: bigint }
/**
 * The pools that were emptied on 6 December, called what their coins call themselves. `way` is the way home for a dollar
 * that is out in the first coin, and `dollar` is about a dollar's worth of it. We chose these six knowing what happened.
 */
export const EMPTIED: Asked[] = [
  { id: 'CALOETA2WI7YK5EZB6M3U4AJ4LTHAHPIYJRFVQ5ZNIIFVIATCNA2L6HZ', name: 'yUSDC/USDC', way: [0, 1], dollar: 1_000_000n },
  { id: 'CCCPRQ475IAG3SETBL5VTQDH7OPKW7PJMPDXN745QIPTQ2GDML34WFRS', name: 'yUSDT/USDC', way: [0, 1], dollar: 1_000_000n },
  { id: 'CDEC52S5X3RUQUGUGVNIH62TH22SQMH4WHNMLMAVCIOWECONKTBOLBDB', name: 'USDT0/yUSDT', way: [1, 0], dollar: 1_000_000n },
  { id: 'CBRURI3VNTEOTTSQ5NZEG4UMUSVEJRGP7UMBZ7WSZSM7DW6X77HSHBRU', name: 'yBTC/BTC', way: [0, 1], dollar: 2_000n },
  { id: 'CAFLSXCYUBFW6ULNWTHQBVPECG3RCTFLGBHFW4SSQSE7KSHT7MKLHCXE', name: 'ySOL/SOL', way: [0, 1], dollar: 10_000_000n },
  { id: 'CBKCQQFO6FOUTWY3RYNNWRAIOQY34CVXDNGR345T2S45XWCVLA3BVCT4', name: 'yETH/ETH', way: [0, 1], dollar: 500_000_000_000_000n },
]

/** Which coin a pool ran out of while it still had another: less than a ten-thousandth is left. -1 if none. */
export function ranOut(before: string[], after: string[]) {
  const gone = before.flatMap((b, i) => (BigInt(after[i]!) * BPS < BigInt(b) ? [i] : []))
  // When all of them go at once, the owners took out what was theirs.
  return gone.length < before.length ? (gone[0] ?? -1) : -1
}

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
