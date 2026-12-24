import { constantProductIn, constantProductOut, formatUnits, mulDivCeil, mulDivFloor, parseUnits } from '@orbit/domain'
import type { CapacityPoint } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { DEPTH_V1, labCandidates, labJudge, measure, trip } from '../src/index.ts'

// Rules that must hold for every number, tried on thousands. The numbers look random but are the same on every run,
// so a failure can be repeated. SEED tries others.
const seed = Number(process.env.SEED ?? 20261224)
function numbers(start = seed) {
  let s = start >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
  return {
    below: (n: number) => next() % n,
    /** Small and huge ones are equally likely: from 1 up to about 10 to the power `digits`. */
    amount: (digits: number) => {
      const long = 1 + (next() % digits)
      return BigInt(Array.from({ length: long }, (_, i) => (i ? next() % 10 : 1 + (next() % 9))).join(''))
    },
  }
}

it('a pool is never worth less after a trade, and never pays out everything', () => {
  const r = numbers()
  for (let n = 0; n < 20_000; n++) {
    const [amount, x, y] = [r.amount(20), r.amount(20), r.amount(20)]
    const fee = BigInt(r.below(1_000))
    const out = constantProductOut(amount, x, y, fee)
    expect(out < y && (x + amount) * (y - out) >= x * y, `${amount} into ${x}/${y}, fee ${fee}`).toBe(true)
  }
})

it('sending more never brings less, and cutting a trade in two never brings more', () => {
  const r = numbers(seed + 1)
  for (let n = 0; n < 20_000; n++) {
    const [a, b, x, y] = [r.amount(16), r.amount(16), r.amount(18), r.amount(18)]
    const [first, both] = [constantProductOut(a, x, y), constantProductOut(a + b, x, y)]
    expect(both >= first, `${a} and ${b} into ${x}/${y}`).toBe(true)
    // Rounding down the first half leaves up to one unit more for the second.
    expect(first + constantProductOut(b, x + a, y - first) <= both + 1n, `${a} then ${b} into ${x}/${y}`).toBe(true)
  }
})

it('there and back never makes money, whatever the pools hold', () => {
  const r = numbers(seed + 2)
  for (let n = 0; n < 20_000; n++) {
    const [amount, x, y] = [r.amount(14), r.amount(18), r.amount(18)]
    const out = constantProductOut(amount, x, y)
    if (out === 0n) continue
    expect(constantProductOut(out, y - out, x + amount) <= amount, `${amount} through ${x}/${y}`).toBe(true)
  }
})

it('the amount we ask for is enough, and one unit less is not', () => {
  const r = numbers(seed + 3)
  for (let n = 0; n < 20_000; n++) {
    const [x, y] = [r.amount(18), r.amount(18) + 1n]
    const want = 1n + (r.amount(18) % (y - 1n || 1n))
    if (want >= y) continue
    const need = constantProductIn(want, x, y)
    expect(constantProductOut(need, x, y) >= want, `${want} out of ${x}/${y}`).toBe(true)
    if (need > 1n) expect(constantProductOut(need - 1n, x, y) < want, `${want} out of ${x}/${y}, one less`).toBe(true)
  }
})

it('rounding never loses more than one unit, and always to the side we said', () => {
  const r = numbers(seed + 4)
  for (let n = 0; n < 20_000; n++) {
    const [a, b, d] = [r.amount(25), r.amount(25), r.amount(20)]
    const [down, up] = [mulDivFloor(a, b, d), mulDivCeil(a, b, d)]
    expect(down * d <= a * b && up * d >= a * b && up - down <= 1n, `${a} * ${b} / ${d}`).toBe(true)
  }
})

it('an amount survives being written down and read back', () => {
  const r = numbers(seed + 5)
  for (let n = 0; n < 5_000; n++) {
    const [atoms, decimals] = [r.amount(30), r.below(19)]
    expect(parseUnits(formatUnits(atoms, decimals), decimals)).toBe(atoms)
  }
})

it('the limit we report is the real one, for pools of any size', async () => {
  const r = numbers(seed + 6)
  let limits = 0
  for (let n = 0; n < 60; n++) {
    // Roughly balanced, as a pool that people use is. Otherwise every answer would be "nothing".
    const pool = (): [bigint, bigint] => {
      const usd = 10n ** 9n + r.amount(16)
      return [usd, (usd * BigInt(9_800 + r.below(500))) / 10_000n]
    }
    const state = { ...DEPTH_V1, pools: { A: pool(), B: pool(), C: pool() } }
    const judge = labJudge(state)
    for (const c of labCandidates(state, 'ODUSD', 'ODEUR')) {
      const found = await measure(c, judge, {})
      const ok = async (amount: bigint) => (await trip(c.stops, amount, judge)).state === 'healthy'
      if (found.largestPassing) expect(await ok(BigInt(found.largestPassing)), `${c.id}: the largest that passes`).toBe(true)
      if (found.certainty === 'exact' && found.firstFailing)
        expect(await ok(BigInt(found.firstFailing)), `${c.id}: the first that fails`).toBe(false)
      if (found.certainty === 'exact' && found.firstFailing && found.largestPassing)
        expect(BigInt(found.firstFailing) - BigInt(found.largestPassing)).toBe(1n)
      // And nothing that we tried on the way says otherwise.
      const wrong = (p: CapacityPoint) =>
        found.certainty === 'exact' &&
        found.largestPassing !== null &&
        BigInt(p.amount) > BigInt(found.largestPassing) &&
        p.verdict === 'pass'
      expect(found.points.some(wrong)).toBe(false)
      if (found.largestPassing) limits++
    }
  }
  // Otherwise this would have proven nothing.
  expect(limits).toBeGreaterThan(60)
})
