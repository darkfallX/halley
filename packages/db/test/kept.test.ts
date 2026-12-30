import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/index.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(async () => {
  await store.db.exec(
    'truncate runs, steps, attempts, events, outbox, observations, chain_events, event_progress, event_gaps, experiments, alerts cascade',
  )
  store.forget('runs', 'looks')
})
afterAll(() => store.close())

const lap = (key: string, parent?: string) =>
  store.createRun(key, {
    network: 'testnet',
    actor: 'dollar',
    idempotencyKey: key,
    route: 'R01',
    params: {},
    steps: ['out'],
    ...(parent && { parent }),
  })
const states = async () => (await store.latestRuns('dollar', 5)).map(r => r.state).toSorted()

it('asks the database once for what has not changed', async () => {
  await lap('a')
  await store.latestRuns('dollar', 5)
  await store.observations('mainnet', 5)
  await store.watchSummary('mainnet')
  const asked = vi.spyOn(store.db, 'query')
  await Promise.all([store.latestRuns('dollar', 5), store.observations('mainnet', 5), store.watchSummary('mainnet')])
  expect(asked).not.toHaveBeenCalled()
  asked.mockRestore()
})

it('never gives an old answer about a run, also to someone who asks while it is being written', async () => {
  expect(await states()).toEqual([])
  const [, during] = await Promise.all([lap('a'), states()])
  expect(during.length).toBeLessThanOrEqual(1)
  expect(await states()).toEqual(['REQUESTED'])
  for (const to of ['VALIDATING', 'BLOCKED'] as const) {
    const moving = store.moveRun('a', to)
    const meanwhile = states()
    await moving
    await meanwhile
    expect(await states()).toEqual([to])
  }
  const saving = store.saveResult('a', { ended: true }, {})
  expect((await store.latestRuns('dollar', 5))[0]!.report).toEqual({ ended: true })
  await saving
  await lap('b')
  await store.db.query(`insert into sessions values ('s', 'hash', 1, now() + interval '1 hour') on conflict do nothing`)
  expect(await store.cancelRun('b', 'dollar')).toBe('closed')
  expect((await store.latestRuns('dollar', 5)).find(r => r.id === 'b')).toMatchObject({ state: 'BLOCKED', cancelled: true })
})

it('never gives an old answer about the real network', async () => {
  expect(await store.observations('mainnet', 5)).toEqual([])
  await store.saveObservation('mainnet', new Date().toISOString(), { n: 1 })
  expect(await store.observations('mainnet', 5)).toMatchObject([{ body: { n: 1 } }])
  expect(await store.watchSummary('mainnet')).toMatchObject({ looks: 1, gaps: [] })
  await store.saveEvents('mainnet', [], 20, { from: 5, to: 9 })
  expect(await store.watchSummary('mainnet')).toMatchObject({ looks: 1, gaps: [{ from: 5, to: 9 }] })
})

it('asks again after a question that failed', async () => {
  const broken = vi.spyOn(store.db, 'query').mockRejectedValueOnce(new Error('no answer'))
  await expect(store.latestRuns('dollar', 5)).rejects.toThrow('no answer')
  broken.mockRestore()
  expect(await store.latestRuns('dollar', 5)).toEqual([])
})

it('sees every kind of work that waits, also a part of a larger run', async () => {
  expect(await store.workWaiting()).toBe(false)
  await lap('a')
  await store.moveRun('a', 'VALIDATING')
  expect(await store.workWaiting()).toBe(false)
  await lap('b', 'a')
  expect([await store.workWaiting(), (await store.claimRun(['R01']))?.id]).toEqual([true, 'b'])
  expect([await store.workWaiting(), await store.claimRun(['R01'])]).toEqual([false, null])
  await store.db.exec(
    `insert into experiments (id, actor, idempotency_key, scenario) values ('00000000-0000-4000-8000-000000000001', 'x', 'x', 'x')`,
  )
  expect(await store.workWaiting()).toBe(true)
})

it('writes nothing about alerts while nothing is wrong', async () => {
  const signal = { key: 'k', network: 'testnet', place: 'p', size: null, severity: 'stopped', title: 't', detail: {} }
  const writes = vi.spyOn(store.db, 'transaction')
  expect(
    await store.alerts.apply([
      { ...signal, good: true },
      { ...signal, key: 'l', good: null },
    ]),
  ).toEqual({ opened: [], closed: [] })
  expect(writes).not.toHaveBeenCalled()
  writes.mockRestore()
  expect(await store.alerts.apply([{ ...signal, good: false }])).toEqual({ opened: ['k'], closed: [] })
  await store.alerts.apply([{ ...signal, good: null }])
  expect((await store.alerts.list({ limit: 1 }))[0]!.detail).toMatchObject({ now: 'unknown' })
  expect(await store.alerts.apply([{ ...signal, good: true }])).toEqual({ opened: [], closed: ['k'] })
})
