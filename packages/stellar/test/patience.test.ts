import type { rpc } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { Chain, NoAnswer } from '../src/index.ts'

afterEach(() => void vi.useRealTimers())
const silence = () =>
  new Promise<never>((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { isAxiosError: true })), 15_000))
const blank = async () => undefined
const answer = async () => ({ sequence: 7 })
const asking = (...replies: (() => Promise<unknown>)[]) =>
  new Chain({ getLatestLedger: () => (replies.length > 1 ? replies.shift()! : replies[0]!)() } as unknown as rpc.Server).ledger()

it('outlasts any mix of silence and blank answers for up to three minutes', async () => {
  vi.useFakeTimers()
  const found = asking(silence, silence, silence, silence, blank, silence, blank, answer)
  await vi.runAllTimersAsync()
  expect(await found).toBe(7)
})
it('gives up in the end, and says that it got no answer', async () => {
  vi.useFakeTimers()
  const [began, found] = [Date.now(), asking(silence, blank, silence).catch((e: unknown) => e)]
  await vi.runAllTimersAsync()
  expect(await found).toBeInstanceOf(NoAnswer)
  expect(Date.now() - began).toBeGreaterThan(180_000)
  expect(Date.now() - began).toBeLessThan(210_000)
})
