import { generateKeyPairSync } from 'node:crypto'
import { type Store, openStore, shownAlert } from '@orbit/db'
import type { PaperLap, PaperState } from '@orbit/sdk'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { Alerter } from '../src/alerts.ts'
import { buildServer } from '../src/server.ts'
import { mirrorOf } from '../src/status.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() => store.db.exec('truncate observations, alerts, subscriptions, deliveries, seen_alerts'))
afterEach(() => void vi.useRealTimers())
afterAll(() => store.close())

const settings = () => ({ store, everyMinutes: null, orbitMinutes: null, readyAccounts: () => 0, watchSeconds: 60 })
const watching = () => mirrorOf(settings())
const alerter = () => new Alerter({ ...settings(), key: generateKeyPairSync('ed25519').privateKey })
const incidents = (open = true) => store.alerts.list({ open, limit: 50 })
/** Moves the clock of this program and of its database. */
const later = (seconds: number) => void vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + seconds * 1_000 })
const lap = (state: PaperState, more: Partial<PaperLap> = {}) => ({
  route: 'R02',
  name: 'Three currencies',
  amount: '10000000',
  state,
  stoppedAt: null,
  reason: null,
  why: null,
  ...more,
})
/** One look, saved as if it was made that long ago. */
const look = async (secondsAgo: number, laps: object[], more: object = {}) => {
  const at = new Date(Date.now() - secondsAgo * 1_000).toISOString()
  return { at, digest: await store.saveObservation('mainnet', at, { at, laps, problems: [], ...more }) }
}

it('is blind when its newest looks told it nothing, however new they are', async () => {
  await look(240, [lap('healthy')])
  const last = await look(180, [lap('healthy')])
  await look(120, [lap('unknown')])
  await look(60, [])
  expect(await watching()).toMatchObject({ current: true, lastSight: last.at }) // two of those can happen to anyone
  await look(0, [lap('unknown'), lap('stale', { route: 'R03' })])
  expect(await watching()).toMatchObject({
    current: false,
    lastSight: last.at,
    routes: [
      { route: 'R02', now: 'stale', confirmed: 'unknown' },
      { route: 'R03', now: 'stale', confirmed: 'unknown' },
    ],
  })
  await look(0, [lap('unknown'), lap('unavailable', { route: 'R03' })]) // a "no" is an answer too
  expect(await watching()).toMatchObject({ current: true })
})

it('says that it lost sight after three looks that told it nothing, to visitors and to a watchdog', async () => {
  const [halley, site] = [alerter(), await buildServer({ ...settings(), addresses: () => null, wake: () => {} })]
  const ready = async () => (await site.inject('/v1/ready')).json().problems
  later(600)
  for (const ago of [180, 120, 60]) await look(ago, [lap('healthy')])
  await look(0, [lap('unknown')])
  await halley.look()
  expect([await incidents(), await ready()]).toEqual([[], []])
  later(120)
  const why = 'nobody answered us'
  for (const ago of [60, 0]) await look(ago, [lap('unknown')], { problems: [why] })
  await halley.look()
  expect(await incidents()).toMatchObject([{ key: 'halley/watcher', severity: 'lost sight', detail: { why } }])
  expect(await ready()).toEqual(['we have lost sight of the real network'])
  await look(0, [lap('healthy')])
  await halley.look()
  expect([await incidents(), await ready()]).toEqual([[], []])
  await site.close()
})

const FELL = { stoppedAt: 'Stellar DEX', reason: 'below_floor', why: 'it would lose 3.37%' } as const
const GONE = { stoppedAt: 'Soroswap', reason: 'no_depth', why: 'nobody is offering this trade' } as const

it('keeps where and why a way stopped, and the looks that show it, after it gets home again', async () => {
  const halley = alerter()
  for (const ago of [300, 240, 180]) await look(ago, [lap('healthy')])
  const first = await look(120, [lap('unsafe_under_policy', FELL)])
  const last = await look(60, [lap('unavailable', GONE)])
  await halley.look()
  const bad = {
    first: { at: first.at, observation: first.digest, ...FELL },
    last: { at: last.at, observation: last.digest, ...GONE },
  }
  expect((await watching()).routes).toMatchObject([{ now: 'unavailable', confirmed: 'bad', bad }])
  // Two good looks do not end it yet, and must not wipe out what was wrong.
  for (const ago of [2, 1]) {
    await look(ago, [lap('healthy')])
    await halley.look()
    expect((await watching()).routes).toMatchObject([{ now: 'healthy', confirmed: 'bad', bad }])
  }
  const kept = {
    title: '$1 would not get home by "Three currencies". It would stop at Soroswap',
    detail: { ...bad.last, first: bad.first },
  }
  expect(await incidents()).toMatchObject([kept])
  await look(0, [lap('healthy')])
  await halley.look()
  expect((await watching()).routes).toMatchObject([{ confirmed: 'good', bad: null }])
  expect(await incidents(false)).toMatchObject([kept])
})

it('keeps the look that began an incident, however long it goes on, and says when it cannot tell any more', async () => {
  const halley = alerter()
  const began = await look(60, [lap('unsafe_under_policy', FELL)])
  await look(0, [lap('unsafe_under_policy', FELL)])
  await halley.look()
  const first = { at: began.at, observation: began.digest, ...FELL }
  expect(await incidents()).toMatchObject([{ detail: { first } }])
  // Far more looks than we compare. The newest "no" is another one by now.
  let last = began
  for (let n = 0; n < 12; n++) {
    later(60)
    last = await look(0, [lap('unavailable', GONE)])
    await halley.look()
  }
  const open = { ended: null, network: 'mainnet', detail: { first, observation: last.digest, now: 'unavailable', ...GONE } }
  expect((await incidents()).map(shownAlert)).toMatchObject([open])
  // Blind now. It stays open, with all we knew, and does not claim to know how it is.
  for (let n = 0; n < 3; n++) {
    later(60)
    await look(0, [lap('unknown')])
    await halley.look()
  }
  const unsure = { ...open, detail: { ...open.detail, now: 'unknown' } }
  expect((await incidents()).map(shownAlert).filter(i => i.network === 'mainnet')).toMatchObject([unsure])
})
