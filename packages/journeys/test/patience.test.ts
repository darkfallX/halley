import { expect, it, vi } from 'vitest'
import { patiently } from '../src/patience.ts'

it('asks again after silence and after an answer it cannot use, and stops at the first good one', async () => {
  const ask = vi.fn<() => Promise<number>>()
  ask.mockRejectedValueOnce(new Error('no connection')).mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValue(3)
  expect(await patiently(ask, { good: prices => prices >= 2, pause: 1 })).toBe(2)
  expect(ask).toHaveBeenCalledTimes(3)
})

it('gives what the last try got once the time is up, good or not', async () => {
  const short = { longest: 20, pause: 5 }
  const silent = vi.fn(() => Promise.reject(new Error('no connection')))
  await expect(patiently(silent, short)).rejects.toThrow('no connection')
  expect(silent.mock.calls.length).toBeGreaterThan(1)
  expect(await patiently(async () => 1, { ...short, good: () => false })).toBe(1)
})
