import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { type Store, openStore } from '../src/index.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() => store.db.exec('truncate rounds'))
afterAll(() => store.close())

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const add = (n: number) => store.rounds.add(id(n), { id: id(n) }, { cards: {} })
const age = (n: number, hours: number) =>
  store.db.query(`update rounds set made_at = now() - $2 * interval '1 hour' where id = $1`, [id(n), hours])

it('gives each copy away once, also when several people ask at the same moment', async () => {
  await Promise.all([1, 2, 3].map(add))
  const got = await Promise.all([1, 2, 3, 4, 5].map(() => store.rounds.take(false)))
  expect(
    got
      .filter(Boolean)
      .map(r => r!.id)
      .sort(),
  ).toEqual([id(1), id(2), id(3)])
  expect([await store.rounds.ready(), await store.rounds.takenToday()]).toEqual([0, 3])
})

it('never gives away a copy whose prices are too old, and throws it away', async () => {
  await Promise.all([1, 2].map(add))
  await age(1, 13)
  expect(await store.rounds.ready()).toBe(1)
  expect([(await store.rounds.take(false))!.id, await store.rounds.take(false)]).toEqual([id(2), null])
  expect(await store.rounds.throwAway()).toBe(1)
  // One that somebody took stays for good, however old it is.
  await age(2, 48)
  expect(await store.rounds.throwAway()).toBe(0)
})

it('remembers what a stopped server left open, and lets the prepared cards go at the end', async () => {
  await add(1)
  await store.rounds.take(true)
  await store.rounds.save(id(1), { state: 'your turn' })
  expect(await store.rounds.open()).toMatchObject([{ id: id(1), ours: true, kit: { cards: {} }, round: { state: 'your turn' } }])
  await store.rounds.close(id(1), { state: 'over' }, { mark: 'found', seconds: 5 })
  expect(await store.rounds.open()).toEqual([])
  expect(await store.rounds.get(id(1))).toEqual({ state: 'over' })
  const kept = await store.db.query('select kit from rounds')
  expect(kept.rows).toEqual([{ kit: null }])
})

it('counts our own tests apart, and hides no miss', async () => {
  const played = [
    { mark: 'found', ours: false, seconds: 4 },
    { mark: 'missed', ours: false, seconds: 90 },
    { mark: 'found', ours: false, seconds: 8 },
    { mark: 'not played', ours: false, seconds: null },
    { mark: 'found', ours: true, seconds: 60 },
  ]
  for (const [n, { mark, ours, seconds }] of played.entries()) {
    await add(n + 1)
    await store.rounds.take(ours)
    await store.rounds.close(id(n + 1), { n }, { mark, seconds })
    // The clock counts whole milliseconds, and a fast computer takes two rounds in one. Then neither is the newer.
    await new Promise(later => setTimeout(later, 3))
  }
  expect(await store.rounds.score(false, ['found'])).toEqual({
    marks: { found: 2, missed: 1, 'not played': 1 },
    seconds: { middle: 6, worst: 8 },
  })
  expect(await store.rounds.score(true, ['found'])).toEqual({ marks: { found: 1 }, seconds: { middle: 60, worst: 60 } })
  expect((await store.rounds.latest<{ n: number }>(9)).map(r => r.round.n)).toEqual([4, 2, 1, 0])
  expect((await store.rounds.latest(2)).length).toBe(2)
})
