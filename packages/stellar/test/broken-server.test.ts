import type { rpc } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { Chain, NoAnswer, Refused } from '../src/index.ts'

afterEach(() => void vi.useRealTimers())

// Word for word what Stellar's test server told a new copy on 28 December 2026, while a part of the server itself was down.
const DOWN =
  'could not read the ledger state at ledger 6489884: could not query captive core: http request errored: ' +
  'Post "http://localhost:11628/getledgerentry": dial tcp [::1]:11628: connect: connection refused'
const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
const says = (error: string) => async () => ({ id: '1', latestLedger: 7, events: [], error })

/** Asks a contract something. The server gives these answers in turn, and repeats the last one. */
function asking(...replies: (() => Promise<unknown>)[]) {
  const simulateTransaction = vi.fn(() => (replies.length > 1 ? replies.shift()! : replies[0]!)())
  const chain = new Chain({ simulateTransaction } as unknown as rpc.Server)
  return { simulateTransaction, reply: chain.read(CONTRACT, 'decimals').catch((e: unknown) => e) }
}

it('asks again when the server says that it is broken itself, whichever way it says so', async () => {
  vi.useFakeTimers()
  const thrown = () => Promise.reject({ code: -32603, message: DOWN })
  const { simulateTransaction, reply } = asking(
    ...Array(6).fill(says(DOWN)),
    ...Array(6).fill(thrown),
    says('HostError: Error(Contract, #7)'),
  )
  await vi.runAllTimersAsync()
  expect(await reply).toMatchObject({ code: 7 })
  expect(simulateTransaction).toHaveBeenCalledTimes(13)
})
it('never calls a broken server a refusal', async () => {
  vi.useFakeTimers()
  const { reply } = asking(says(DOWN))
  await vi.runAllTimersAsync()
  expect(await reply).toBeInstanceOf(NoAnswer)
  expect(await reply).not.toBeInstanceOf(Refused)
})
it('takes a real refusal at once, even if a contract uses the same words', async () => {
  const { simulateTransaction, reply } = asking(says(`HostError: Error(Contract, #9) ${DOWN}`))
  expect(await reply).toMatchObject({ code: 9 })
  expect(simulateTransaction).toHaveBeenCalledTimes(1)
})
