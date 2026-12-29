import type { PriceNow } from '@orbit/sdk'
import { expect, it, vi } from 'vitest'
import { priceKeeper } from '../src/ready.ts'

const START = Date.parse('2026-12-29T18:00:00Z')
const price = (goodFor: number, tx = 'a') => ({ tx, validUntil: new Date(START + goodFor).toISOString() }) as PriceNow

it('has the last price at hand, so nobody waits', async () => {
  const fetchOne = vi.fn(async () => price(180_000))
  const prices = priceKeeper(fetchOne, () => START)
  prices.refresh()
  await vi.waitFor(() => expect(prices.ready()).not.toBeNull())
  expect(await prices.get()).toEqual(price(180_000))
  expect(fetchOne).toHaveBeenCalledTimes(1)
})
it('asks again when the one at hand is about to run out', async () => {
  let now = START
  let n = 0
  const prices = priceKeeper(
    async () => price(180_000 * ++n, `${n}`),
    () => now,
  )
  await prices.get()
  now += 166_000
  expect(prices.ready()).toBeNull()
  expect((await prices.get())!.tx).toBe('2')
})
it('asks once when two want to know at the same time', async () => {
  const fetchOne = vi.fn(async () => price(180_000))
  const prices = priceKeeper(fetchOne, () => START)
  prices.refresh()
  await Promise.all([prices.get(), prices.get()])
  expect(fetchOne).toHaveBeenCalledTimes(1)
})
it('keeps a good price when the next one does not come', async () => {
  let isDown = false
  const prices = priceKeeper(
    async () => {
      if (isDown) throw new Error('no internet')
      return price(180_000)
    },
    () => START,
  )
  await prices.get()
  isDown = true
  prices.refresh()
  await new Promise(done => setTimeout(done))
  expect(prices.ready()).not.toBeNull()
})
it('says so when there is none', async () => {
  expect(await priceKeeper(async () => null).get()).toBeNull()
})
