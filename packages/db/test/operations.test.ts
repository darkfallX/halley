import { afterAll, beforeAll, expect, it } from 'vitest'
import { FACTS } from '../src/facts.ts'
import { openStore, type Store } from '../src/index.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())

const day = (time: string) => new Date(`2026-12-24T${time}Z`)
const lap = async (
  id: string,
  time: string,
  to: 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'RECOVERY_REQUIRED',
  seconds: number,
  report: object | null,
  reason?: string,
) => {
  await store.createRun(id, { network: 'testnet', actor: 'public-lap', idempotencyKey: id, route: 'R01', params: {}, steps: ['out'] })
  for (const state of ['VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING'] as const) await store.moveRun(id, state)
  await store.moveRun(id, to, reason ? { reason } : {})
  if (report) await store.saveResult(id, report, {})
  await store.db.query('update runs set created_at = $2 where id = $1', [id, day(time)])
  await store.db.query(
    `update events set created_at = $2::timestamptz + make_interval(secs => case when body->>'to' = $3 then $4::float8 else 0 end) where run_id = $1`,
    [id, day(time), to, seconds],
  )
}
const accounting = { networkFees: '400', principalDelta: '-100' }

it('counts every lap that was ever due, also the ones that never left', async () => {
  const s = await openStore()
  const laps = async (now: string) => {
    const r = await s.record('public-lap', 5, day(now).getTime())
    return r && [r.since, r.due, r.home, r.neverLeft]
  }
  expect(await laps('08:00:00')).toBeNull()
  const add = (id: string, time: string, state: string, actor = 'public-lap') =>
    s.db.query(
      `insert into runs (id, network, actor, idempotency_key, request_digest, route, state, created_at) values ($1, 'testnet', $2, $1, '', 'R01', $3, $4)`,
      [id, actor, state, day(time)],
    )
  await add('a', '08:01:00', 'COMPLETED')
  await add('b', '08:05:01', 'FAILED')
  await add('c', '08:07:00', 'COMPLETED') // the same five minutes again, twice, so it was due once and got home once
  await add('h', '08:08:00', 'COMPLETED')
  await add('d', '08:10:00', 'PARTIAL')
  await add('e', '08:20:02', 'COMPLETED') // nothing left at 08:15
  await add('f', '08:25:00', 'COMPLETED') // too early to count
  await add('g', '08:15:00', 'COMPLETED', 'a visitor')
  const since = day('08:01:00').toISOString()
  expect(await laps('08:27:00')).toEqual([since, 5, 3, 1])
  expect(await laps('08:31:00')).toEqual([since, 6, 4, 1])
  expect(await laps('08:04:00')).toEqual([since, 0, 0, 0])
  await s.close()
}, 60_000)

it('says nothing about an empty window, and does not invent numbers', async () => {
  const r = await store.operations(day('01:00:00'), null, day('02:00:00'))
  expect(r).toMatchObject({
    hours: 1,
    settling: null,
    laps: { due: 0, started: 0, seconds: null },
    cost: { feesPerLap: null },
    transactions: { sent: 0, oldestWaitingSeconds: null },
  })
})

it('counts what was due against what ran, and names every lap that did not get home', async () => {
  await lap('one', '10:00:01', 'COMPLETED', 20, { stoppedAt: null, accounting })
  await lap('two', '10:05:01', 'COMPLETED', 40, { stoppedAt: null, accounting: { networkFees: '600', principalDelta: '-300' } })
  await lap('three', '10:20:01', 'FAILED', 5, {
    stoppedAt: { fault: 'route', reason: 'the pool is empty' },
    accounting: { networkFees: '0', principalDelta: '0' },
  })
  await lap('four', '10:25:01', 'RECOVERY_REQUIRED', 5, null, 'our worker stopped during this lap')
  const r = await store.operations(day('09:58:00'), 5, day('10:32:00'))
  expect(r.laps).toMatchObject({
    due: 6,
    dueAndHome: 2,
    started: 4,
    home: 2,
    stopped: 1,
    ourFault: 1,
    travelling: 0,
    seconds: { n: 2, p50: 20, p95: 40, worst: 40 },
  })
  expect(r.laps.skipped).toEqual([{ from: '2026-12-24T10:10:00.000Z', to: '2026-12-24T10:20:00.000Z', laps: 2 }])
  expect(r.laps.failures.map(f => [f.whose, f.why])).toEqual([
    ['route', 'the pool is empty'],
    ['ours', 'our worker stopped during this lap'],
  ])
  expect(r.recovered).toMatchObject([{ id: 'four', closedAs: 'RECOVERY_REQUIRED' }])
  // The lap without a report has no known cost, so three are averaged and not four.
  expect(r.cost).toEqual({ laps: 3, feesTotal: '1000', feesPerLap: '333', lostTotal: '400', lostPerLap: '133' })
})

it('counts a payment when it was sent, whenever its run had begun', async () => {
  const s = await openStore()
  const send = async (id: string, began: string, sentAt: string) => {
    await s.createRun(id, { network: 'testnet', actor: 'visitor', idempotencyKey: id, route: 'R01', params: {}, steps: ['a'] })
    for (const state of ['OBSERVED', 'QUOTED', 'SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const)
      await s.moveStep(id, 0, state)
    const generation = (await s.lease(id, id, 60))!
    await s.recordAttempt(id, 0, { network: 'testnet', hash: id, source: id, generation, validUntil: 1 })
    await s.db.query('update runs set created_at = $2 where id = $1', [id, new Date(began)])
    await s.db.query(
      `update events set created_at = case when body->>'to' = 'SUBMITTED' then $3 else $2 end::timestamptz where run_id = $1`,
      [id, began, sentAt],
    )
  }
  await send('just before', '2026-12-24T09:59:50Z', '2026-12-24T10:00:10Z')
  await send('days before', '2026-12-21T10:00:00Z', '2026-12-24T10:30:00Z') // our worker had stopped, and a new one went on with it
  await send('too early', '2026-12-24T09:50:00Z', '2026-12-24T09:59:59Z')
  await send('too late', '2026-12-24T10:59:50Z', '2026-12-24T11:00:05Z')
  const sent = async () => (await s.operations(day('10:00:00'), null, day('11:00:00'))).transactions.sent
  expect(await sent()).toBe(2)
  // The same once it is packed, and only what was worked out about it is left.
  await s.db.query(`update runs r set facts = ${FACTS} where id = 'just before'`)
  await s.db.exec(`delete from outbox where run_id = 'just before'; delete from events where run_id = 'just before'`)
  expect(await sent()).toBe(2)
  await s.close()
}, 60_000)

it('measures how long a transaction took to settle, and notices one that never did', async () => {
  const id = 'sender'
  await store.createRun(id, { network: 'testnet', actor: 'visitor', idempotencyKey: id, route: 'R01', params: {}, steps: ['a', 'b'] })
  for (const [seq, hash] of [
    [0, 'aa'],
    [1, 'bb'],
  ] as const) {
    for (const s of ['OBSERVED', 'QUOTED', 'SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const)
      await store.moveStep(id, seq, s)
    const generation = (await store.lease('acc', id, 60))!
    await store.recordAttempt(id, seq, { network: 'testnet', hash, source: 'acc', generation, validUntil: 1 })
  }
  await store.settleAttempt(id, 0, 'aa', 'success', 7)
  await store.db.query('update runs set created_at = $2 where id = $1', [id, day('12:00:00')])
  await store.db.query(
    `update events set created_at = $2::timestamptz + make_interval(secs => case when body->>'to' = 'CONFIRMED' then 4 else 0 end) where run_id = $1`,
    [id, day('12:00:00')],
  )
  const r = await store.operations(day('11:00:00'), null, day('12:01:00'))
  expect(r.settling).toEqual({ n: 1, p50: 4, p95: 4, worst: 4 })
  expect(r.transactions).toEqual({ sent: 2, landed: 1, refused: 0, failed: 0, expired: 0, waiting: 1, oldestWaitingSeconds: 60 })

  // Turned down, and that is what the trip was testing. Without a report that says so, it is a failure.
  await store.settleAttempt(id, 1, 'bb', 'failed', 8)
  const count = async () => (await store.operations(day('11:00:00'), null, day('12:01:00'))).transactions
  expect(await count()).toMatchObject({ sent: 2, landed: 1, refused: 0, failed: 1 })
  await store.saveResult(id, { steps: [{ result: 'failed', tx: { hash: 'bb' } }] }, {})
  expect(await count()).toMatchObject({ refused: 0, failed: 1 })
  await store.saveResult(id, { steps: [{ result: 'refused, as it should be', tx: { hash: 'bb' } }] }, {})
  expect(await count()).toMatchObject({ sent: 2, landed: 1, refused: 1, failed: 0 })
})
