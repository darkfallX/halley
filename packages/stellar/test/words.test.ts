import { readFile } from 'node:fs/promises'
import { type rpc, xdr } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { Chain, answerOf } from '../src/index.ts'
import { answerIn, wordsOf } from '../src/words.ts'

/** Two real refusals by our guard, 23 December 2026, and what the ledger keeps of each. Both were kept from Stellar's own servers. */
const words: Record<string, string> = JSON.parse(await readFile('evidence/words.json', 'utf8'))
const TOO_LARGE = 'e1e49f012b2e362a4999aa82e60b6b12f87359e1460976f801214d579a0092b5'
const TOO_LATE = '212c3cf65f11d71ae158dda6b7c03bcdfd97c5da32c9536e6656308d466bfaa3'
const kept: Record<string, string> = {
  [TOO_LARGE]: 'AAAAAAAAHGEAAAAAAAAAAQAAAAAAAAAYAAAAAAdCmFwJCaxGSs8WQMaEMusXqMHwuut20HbptuUNYo6+AAAAAA==',
  [TOO_LATE]: 'AAAAAAAAHFAAAAAAAAAAAQAAAAAAAAAYAAAAACaXXHW/06/rjiQsqC7WgsIwAtI55hOvNuYnCgQhX5Q9AAAAAA==',
}
const UNDONE = 'AAAAAAAAVtf/////AAAAAQAAAAAAAAAY/////gAAAAA='
afterEach(() => void vi.unstubAllGlobals())

it('takes an answer only from words that the ledger has the fingerprint of', () => {
  expect(answerIn(words[TOO_LARGE]!, kept[TOO_LARGE]!)).toEqual({ answer: ['Refused', 14] })
  expect(answerIn(words[TOO_LATE]!, kept[TOO_LATE]!)).toEqual({ answer: ['Refused', 12] })
  // Real words, but of another transaction.
  expect(answerIn(words[TOO_LATE]!, kept[TOO_LARGE]!)).toBeNull()
  const lie = Buffer.from(words[TOO_LATE]!, 'base64')
  lie.writeUInt32BE(14, 32)
  expect(xdr.InvokeHostFunctionSuccessPreImage.fromXDR(lie).returnValue.toXDR('hex').slice(-8)).toBe('0000000e')
  expect(answerIn(lie.toString('base64'), kept[TOO_LATE]!)).toBeNull()
  expect(answerIn(words[TOO_LARGE]!, UNDONE)).toBeNull()
})

/** A finished transaction, as a server tells it. */
const told = (hash: string) => {
  const { returnValue, events } = xdr.InvokeHostFunctionSuccessPreImage.fromXDR(words[hash]!, 'base64')
  return {
    status: 'SUCCESS',
    ledger: 7,
    latestLedger: 7,
    returnValue,
    events: { contractEventsXdr: [events] },
    resultXdr: xdr.TransactionResult.fromXDR(kept[hash]!, 'base64'),
  } as unknown as rpc.Api.GetSuccessfulTransactionResponse
}
const chain = (answer: object) => new Chain({ getTransaction: async () => answer } as unknown as rpc.Server)

it('keeps the words of whatever settles, and none that leave something out', async () => {
  expect(await chain(told(TOO_LARGE)).settle(TOO_LARGE, 0)).toMatchObject({ value: ['Refused', 14], words: words[TOO_LARGE] })
  expect(await chain(told(TOO_LARGE)).words(TOO_LARGE)).toBe(words[TOO_LARGE])
  // An older server says nothing about events. An ordinary payment has no answer at all.
  expect(wordsOf({ ...told(TOO_LARGE), events: undefined as never })).toBeUndefined()
  const { returnValue, ...payment } = told(TOO_LARGE)
  expect(wordsOf(payment)).toBeUndefined()
})

it('tells apart "no reason" and "I no longer know"', async () => {
  const gone = { status: 'NOT_FOUND', latestLedger: 9 }
  expect(await chain(gone).words(TOO_LARGE)).toBeUndefined()
  expect(await chain(gone).failureCode(TOO_LARGE)).toBeUndefined()
  expect(await chain(told(TOO_LARGE)).failureCode(TOO_LARGE)).toBeNull()
})

it('checks old words against the public record, long after every server forgot them', async () => {
  const [record, asked] = [vi.fn(), [] as string[]]
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'GET') return record() as Response
    const { id, method } = (await request.json()) as { id: number; method: string }
    asked.push(method)
    const result =
      method === 'getNetwork'
        ? { passphrase: 'Test SDF Network ; September 2015', protocolVersion: 27 }
        : { status: 'NOT_FOUND', latestLedger: 9, latestLedgerCloseTime: '9', oldestLedger: 8, oldestLedgerCloseTime: '8' }
    return Response.json({ jsonrpc: '2.0', id, result })
  })
  record.mockImplementation(() => Response.json({ successful: true, result_xdr: kept[TOO_LARGE] }))
  expect(await answerOf(TOO_LARGE, words[TOO_LARGE])).toEqual({ answer: ['Refused', 14] })
  expect(await answerOf(TOO_LARGE, words[TOO_LATE])).toBe('mismatch')
  expect(asked).toEqual([])
  expect(await answerOf(TOO_LARGE)).toBe('forgotten')
  expect(asked).toEqual(['getNetwork', 'getTransaction'])
  record.mockImplementation(() => new Response('{}', { status: 404 }))
  expect(await answerOf(TOO_LARGE, words[TOO_LARGE])).toBe('missing')
})
