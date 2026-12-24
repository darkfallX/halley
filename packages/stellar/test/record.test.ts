import { afterEach, expect, it, vi } from 'vitest'
import { NoAnswer, isNoAnswer, publicRecord } from '../src/index.ts'

afterEach(() => void vi.unstubAllGlobals())
/** Gives these replies in turn, and the last one for ever. */
const replies = (...list: (() => Promise<Response>)[]) => {
  const ask = vi.fn(() => (list.length > 1 ? list.shift()! : list[0]!)())
  vi.stubGlobal('fetch', ask)
  return ask
}
const lost = () => Promise.reject(new TypeError('fetch failed'))
const says =
  (status: number, body = '{}') =>
  async () =>
    new Response(body, { status })

it('asks the public record again after a lost connection, a busy server and half an answer', async () => {
  const ask = replies(lost, says(503), says(200, '{"cut'), says(200, '{"successful":true}'))
  expect(await publicRecord('/transactions/ab', { forMs: 20_000 })).toEqual({ successful: true })
  expect(ask).toHaveBeenCalledTimes(4)
})
it('keeps "there is no such thing" apart from "we could not find out"', async () => {
  replies(says(404))
  expect(await publicRecord('/transactions/ab')).toBeNull()
  replies(lost)
  const silence = await publicRecord('/transactions/ab', { forMs: 1_000 }).catch((e: unknown) => e)
  expect(silence).toBeInstanceOf(NoAnswer)
  expect([silence, new TypeError('fetch failed'), new Error('it does not add up')].map(isNoAnswer)).toEqual([true, true, false])
})
it('does not ask again when the record says that the question is wrong', async () => {
  const ask = replies(says(400))
  await expect(publicRecord('/transactions/ab')).rejects.toThrow('refused')
  expect(ask).toHaveBeenCalledTimes(1)
})
