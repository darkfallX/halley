import { afterEach, expect, it, vi } from 'vitest'
import { shared } from '../src/shared.ts'

afterEach(() => void vi.useRealTimers())

it('works something out once for everyone who asks at the same time, and again when it is old', async () => {
  vi.useFakeTimers()
  let worked = 0
  const ask = shared(1_000, async () => (await new Promise(done => setTimeout(done, 5_000)), ++worked))
  const both = Promise.all([ask(), ask()])
  await vi.advanceTimersByTimeAsync(4_000)
  const late = ask() // still being worked out, so this one waits too
  await vi.advanceTimersByTimeAsync(1_000)
  expect([...(await both), await late, await ask()]).toEqual([1, 1, 1, 1])
  await vi.advanceTimersByTimeAsync(1_001)
  const again = ask()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(await again).toBe(2)
})

it('never keeps a failure', async () => {
  let tries = 0
  const ask = shared(60_000, async () => {
    if (!tries++) throw new Error('no')
    return 'yes'
  })
  await expect(ask()).rejects.toThrow('no')
  expect(await ask()).toBe('yes')
})
