import { type rpc, nativeToScVal, xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import type { Manifest } from '../src/manifest.ts'
import { type Trade, pairUp, recount, tradesOf } from '../src/recount.ts'

const trade = (account: string, route: string, number: number, paid: string, got: string, ledger: number): Trade => ({
  account,
  route,
  number,
  paid,
  got,
  ledger,
  tx: `${account}-${number}`,
  at: '2026-12-25T03:02:59Z',
})
const NOW = 10_000

it('counts a dollar as home only when the next trade of its account sent the same amount back', () => {
  const trades = [
    trade('home', 'OUT', 0, '100', '99', 100),
    trade('home', 'HOME', 1, '99', '98', 104),
    trade('lost', 'OUT', 0, '100', '99', 200),
    trade('skipped a number', 'OUT', 0, '100', '99', 300),
    trade('skipped a number', 'HOME', 2, '99', '98', 304),
    trade('less than it had', 'OUT', 0, '100', '99', 400),
    trade('less than it had', 'HOME', 1, '98', '97', 404),
    // A trade on another route is not a lap.
    trade('a trip', 'SOROSWAP', 0, '100', '99', 500),
  ]
  const { left, home, onTheWay, away } = pairUp(trades, NOW)
  expect([left, home, onTheWay]).toEqual([4, 1, 0])
  expect(away.map(a => [a.account, a.tx])).toEqual([
    ['lost', 'lost-0'],
    ['skipped a number', 'skipped a number-0'],
    ['less than it had', 'less than it had-0'],
  ])
})

it('does not call a dollar missing while its lap may still be flying, and says which ones came home late', () => {
  const trades = [
    trade('just left', 'OUT', 4, '100', '99', NOW - 10),
    trade('late', 'OUT', 0, '100', '99', 1_000),
    trade('late', 'HOME', 1, '99', '98', 1_720),
  ]
  expect(pairUp(trades, NOW)).toEqual({
    left: 2,
    home: 1,
    onTheWay: 1,
    away: [],
    late: [{ account: 'late', out: 'late-0', home: 'late-1', seconds: 3_600 }],
  })
  // The same dollar, five minutes on.
  expect(pairUp(trades, NOW + 60).away).toMatchObject([{ account: 'just left' }])
})

const [ANN, BOB] = ['GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', 'GBVLM7KSDTVL6Z7AVZUG75B6KRL3UTD2CVTER34GEVQ2N7RP4UJDV7BI']
const cursorAt = (ledger: number) => `${BigInt(ledger) << 32n}-0`
const event = (account: string, route: string, nonce: bigint, debit: bigint, credit: bigint, ledger: number) =>
  ({
    topic: [xdr.ScVal.scvSymbol('executed'), nativeToScVal(account, { type: 'address' }), xdr.ScVal.scvSymbol(route)],
    value: nativeToScVal({ nonce, receipt: { debit, credit } }),
    txHash: `${route} of ${account.slice(0, 2)}`,
    ledger,
    ledgerClosedAt: '2026-12-25T03:02:59Z',
  }) as unknown as rpc.Api.EventResponse

/** A server that tells a little at a time, as Stellar's does. */
function server(pages: { events: rpc.Api.EventResponse[]; upTo: number }[]) {
  const asked: object[] = []
  return {
    asked,
    getHealth: async () => ({ oldestLedger: 1_000 }) as rpc.Api.GetHealthResponse,
    getEvents: async (question: object) => {
      asked.push(question)
      const page = pages[Math.min(asked.length, pages.length) - 1]!
      return {
        events: page.events,
        cursor: cursorAt(page.upTo),
        latestLedger: NOW,
        oldestLedger: 1_000,
        latestLedgerCloseTime: '1798300000',
        oldestLedgerCloseTime: '1798000000',
      } as rpc.Api.GetEventsResponse
    },
  }
}
const ALL = [
  { events: [event(ANN, 'OUT', 0n, 100n, 99n, 2_000), event(BOB, 'OUT', 0n, 100n, 99n, 2_001)], upTo: 2_001 },
  // Nothing in between is not the end.
  { events: [], upTo: 6_000 },
  { events: [event(ANN, 'HOME', 1n, 99n, 98n, 6_001)], upTo: 6_001 },
  { events: [], upTo: NOW },
]
const m = { guard: 'GUARD', assets: { ODEUR: 'EURO' }, deployedAt: '2026-12-25T01:54:45Z' } as Manifest

it('reads on over a quiet time until the server has told everything', async () => {
  const s = server(ALL)
  const { trades, questions } = await tradesOf(s, 'GUARD', 0)
  expect(trades.map(t => [t.account, t.route, t.number, t.paid])).toEqual([
    [ANN, 'OUT', 0, '100'],
    [BOB, 'OUT', 0, '100'],
    [ANN, 'HOME', 1, '99'],
  ])
  expect([questions, s.asked[0], s.asked[1]]).toMatchObject([5, { startLedger: 1_012 }, { cursor: cursorAt(2_001) }])
})

it('counts nothing at all when the server does not tell everything, and asks again when it is busy', async () => {
  await expect(tradesOf(server([ALL[0]!, { events: [], upTo: 6_000 }]), 'GUARD', 0)).rejects.toThrow('nothing was counted')
  const [s, busy] = [server(ALL), { left: 2 }]
  const { getEvents } = s
  s.getEvents = async question => (busy.left-- > 0 ? Promise.reject(new Error('503')) : getEvents(question))
  expect((await tradesOf(s, 'GUARD', 0)).trades).toHaveLength(3)
})

it('names every dollar that is missing, with what its account still holds, and says how far back it could look', async () => {
  const report = await recount({ server: server(ALL), balance: async () => 99n }, m, 0)
  expect(report).toMatchObject({ left: 2, home: 1, away: [{ account: BOB, tx: 'OUT of GB', got: '99', holds: '99' }], questions: 5 })
  const silent = { server: server(ALL), balance: async () => Promise.reject(new Error('silent')) }
  expect((await recount(silent, m, 0)).away[0]!.holds).toBeNull()
  // The server remembers from 23 December here, so contracts made on 1 December have laps that it forgot.
  const age = async (deployedAt: string) =>
    (await recount({ server: server(ALL), balance: async () => 0n }, { ...m, deployedAt }, 0)).everyLap
  const oldest = 1_798_000_000_000
  expect([await age(new Date(oldest + 1_000).toISOString()), await age(new Date(oldest - 1_000).toISOString())]).toEqual([true, false])
})
