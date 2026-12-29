import { type Store, openStore } from '@orbit/db'
import { type CheckedSwap, REAL_LOSS, noteOf, saidBy } from '@orbit/sdk'
import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { Marker } from '../src/marks.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() => store.db.exec('truncate price_notes, marks'))
afterAll(() => store.close())

const usd = (price: string) => ({ usd: price.replace('.', '').padEnd(15, '0'), used: [], rejected: [] })
const PRICES = { USDC: usd('1.0000'), EURC: usd('1.0672'), XLM: usd('0.1103') }
const AT = Date.parse(REAL_LOSS.at)
const clock = (seconds: number) => new Date(AT + seconds * 1_000)
const { pool: _, next: __, ...lossy } = REAL_LOSS
const swap = (tx: string, seconds: number, change: Partial<CheckedSwap> = {}): CheckedSwap => ({
  ...lossy,
  tx,
  at: clock(seconds).toISOString(),
  ...change,
})
const fair = { got: '4096000000', lossBps: 0, lost: '266746' }

/** `closes` says when each price lands, in seconds from the swap of 24 December. */
function marker(closes: number[], settled: CheckedSwap[] = []) {
  const sent: string[] = []
  const chain = {
    sendClassic: async (_: unknown, [operation]: any[]) => {
      sent.push(Buffer.from(`${operation.body.manageDataOp.dataValue}`, 'hex').toString())
      return { hash: `price${sent.length}`, ledger: 100 + sent.length }
    },
    closedAt: async () => clock(closes.shift()!),
  }
  const swaps = { settled: (since: number) => settled.filter(s => Date.parse(s.at) >= since) }
  return { sent, it: new Marker({ store, chain: chain as never, key: Keypair.random(), swaps }) }
}

it('writes its price on Stellar as plain text, and leaves out what nobody agrees on', async () => {
  const { sent, it: m } = marker([0, 60])
  await m.write({ at: clock(-9).toISOString(), prices: PRICES })
  await m.write({ at: clock(51).toISOString(), prices: { ...PRICES, XLM: { usd: null, used: [], rejected: [] } } })
  await m.write({ at: clock(111).toISOString(), prices: { USDC: PRICES.USDC } })
  expect(sent).toEqual(['USDC 1.0000000 EURC 1.0672000 XLM 0.1103000', 'USDC 1.0000000 EURC 1.0672000 XLM ?'])
  expect(noteOf({ USDC: usd('12345.6789'), EURC: usd('12345.6789'), XLM: usd('12345.6789') }).length).toBeLessThanOrEqual(64)
  expect(saidBy(sent[0]!, REAL_LOSS)).toBe(518)
  expect(saidBy(sent[1]!, { ...REAL_LOSS, from: 'XLM' })).toBeNull()
})

it('is marked by the real swaps: right, wrong and missed, with both limits', async () => {
  const { it: m } = marker(
    [-10],
    [
      swap('real', 0),
      swap('fair', 5, fair),
      // Our price would have refused this one, and it turned out to be fair.
      swap('wrong', 10, { ...fair, got: '4040000000' }),
      // It lost more than half a percent, and our price saw only a part of that.
      swap('missed', 15, { got: '4081000000', lossBps: 60, lost: '25000000' }),
    ],
  )
  await m.write({ at: clock(-20).toISOString(), prices: PRICES })
  await m.mark()
  await m.mark()
  const seen = await m.report()
  expect(seen.scores).toEqual([
    { limitBps: 50, judged: 4, rightlyRefused: 1, wronglyRefused: 1, rightlyPassed: 1, missed: 1, kept: REAL_LOSS.lost },
    { limitBps: 100, judged: 4, rightlyRefused: 1, wronglyRefused: 1, rightlyPassed: 1, missed: 1, kept: REAL_LOSS.lost },
  ])
  expect(seen).toMatchObject({ notes: 1, noPrice: 0, since: clock(-10).toISOString(), newest: { tx: 'price1' } })
  expect(seen.telling.map(t => t.swap.tx)).toEqual(['missed', 'wrong', 'real'])
  expect(seen.telling.at(-1)).toMatchObject({ saidBps: 518, price: 'price1' })
})

it('never uses a price that reached Stellar after the swap, or one that is too old', async () => {
  const { it: m } = marker([-400, 1], [swap('early', -500), swap('between', 0), swap('after', 2)])
  await m.write({ at: clock(-410).toISOString(), prices: PRICES })
  await m.write({ at: clock(-1).toISOString(), prices: PRICES })
  await m.mark()
  const seen = await m.report()
  // The one from before our first price is not ours to judge. The next had only a price that was over three minutes old.
  expect([seen.noPrice, seen.scores[1]!.judged]).toEqual([1, 1])
  expect(seen.latest.map(l => [l.swap.tx, l.saidBps, l.price])).toEqual([
    ['after', 518, 'price2'],
    ['between', null, null],
  ])
})

it('never changes a mark afterwards', async () => {
  const swaps = [swap('real', 0)]
  const { it: m } = marker([-10], swaps)
  await m.write({ at: clock(-20).toISOString(), prices: PRICES })
  await m.mark()
  swaps[0] = swap('real', 0, fair)
  await store.db.query(`update price_notes set note = 'USDC 1.0000000 EURC 1.0000000 XLM ?'`)
  await m.mark()
  expect((await m.report()).telling).toMatchObject([{ saidBps: 518, swap: { got: REAL_LOSS.got } }])
})
