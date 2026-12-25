import { type rpc, xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { Chain, Refused } from '../src/index.ts'

const server = (result: string, events: string[] = [], status = 'FAILED') =>
  new Chain({
    getTransaction: async () => ({
      status,
      latestLedger: 1,
      ledger: 1,
      resultXdr: xdr.TransactionResult.fromXDR(result, 'base64'),
      diagnosticEventsXdr: events.map(e => xdr.DiagnosticEvent.fromXDR(e, 'base64')),
    }),
  } as unknown as rpc.Server)

/** A failed transaction with one operation, as Stellar writes it down. */
function result(operation: number, code: number) {
  const bytes = Buffer.alloc(32)
  bytes.writeInt32BE(-1, 8)
  bytes.writeInt32BE(1, 12)
  bytes.writeInt32BE(operation, 20)
  bytes.writeInt32BE(code, 24)
  return bytes.toString('base64')
}
const [EXCHANGE, CONTRACT] = [13, 24]

it('reads who said no, and why, from a trade that failed for real', async () => {
  // d07c8ad06fd8… on the test network, 25 December 2026. Our two prices were 65 and 70 seconds old, and the guard takes 60.
  const undone = await server('AAAAAAAAVtf/////AAAAAQAAAAAAAAAY/////gAAAAA=', [
    'AAAAAAAAAAAAAAABUC0gt6ZIixt2B2n+cVMib9UN912TU49S6AK3WYOoioQAAAACAAAAAAAAAAIAAAAPAAAABWVycm9yAAAAAAAAAgAAAAAAAAAMAAAADgAAADZlc2NhbGF0aW5nIE9rKFNjRXJyb3JUeXBlOjpDb250cmFjdCkgZnJhbWUtZXhpdCB0byBFcnIAAA==',
    'AAAAAAAAAAAAAAAAAAAAAgAAAAAAAAACAAAADwAAAA5ob3N0X2ZuX2ZhaWxlZAAAAAAAAgAAAAAAAAAMAAAAAQ==',
  ]).whyUndone('d07c8ad0')
  expect(undone).toBeInstanceOf(Refused)
  expect(undone).toMatchObject({ code: 12, by: 'CBIC2IFXUZEIWG3WA5U744KTEJX5KDPXLWJVHD2S5ABLOWMDVCFIJUUY' })
})

it('tells a no from the market apart from our own bad estimate', async () => {
  const why = (operation: number, code: number) => server(result(operation, code)).whyUndone('ab')
  expect(await why(EXCHANGE, -12)).toEqual(new Refused('Stellar undid ab: less would have arrived than we accept'))
  expect(await why(CONTRACT, -2)).toEqual(new Refused('Stellar undid ab: a contract broke down'))
  for (const [operation, code] of [
    [CONTRACT, -3],
    [CONTRACT, -5],
    [EXCHANGE, -2],
  ] as const)
    expect([code, (await why(operation, code)) instanceof Refused]).toEqual([code, false])
})

it('admits it when nobody kept the reason', async () => {
  const never = Buffer.alloc(16)
  never.writeInt32BE(-5, 8) // txBadSeq: it never got as far as an operation
  expect((await server(never.toString('base64')).whyUndone('ab')).message).toContain('could not find out why')
})
