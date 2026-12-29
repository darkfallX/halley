import { afterEach, expect, it, vi } from 'vitest'
import type { Kit } from '../src/journey.ts'
import { EURC, ONE, USDC } from '../src/money.ts'
import { leastOf, worthOf } from '../src/worth.ts'

const usd: Record<string, bigint | null> = {}
vi.mock('@orbit/mirror', async real => ({
  ...(await real<object>()),
  fairPrice: async (_: unknown, coin: string) => ({ usd: usd[coin] ?? null }),
}))
const kit = { real: { provider: async () => ({ provider: {} }), look: () => ({}) } } as unknown as Kit
afterEach(() => {
  for (const coin of Object.keys(usd)) delete usd[coin]
})

it('works out what the money is worth from prices outside the exchange', async () => {
  Object.assign(usd, { USDC: 10_000_000n, EURC: 10_680_000n })
  const worth = await worthOf(kit, USDC, EURC, ONE)
  expect(worth).toBe(9_363_295n)
  // The test exchange once gave 0.009263 euros for a dollar.
  expect(leastOf(worth!)).toBe(9_082_396n)
})

it('has no opinion when a price is missing, or when nobody answers', async () => {
  usd.USDC = 10_000_000n
  expect(await worthOf(kit, USDC, EURC, ONE, 0)).toBeNull()
  const silent = { real: { provider: async () => Promise.reject(new Error('no connection')) } } as unknown as Kit
  expect(await worthOf(silent, USDC, EURC, ONE, 0)).toBeNull()
})
