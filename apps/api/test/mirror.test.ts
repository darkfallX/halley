import { generateKeyPairSync } from 'node:crypto'
import { type Store, openStore, shownAlert } from '@orbit/db'
import { Halley, type PaperLap, type PaperState } from '@orbit/sdk'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { Alerter } from '../src/alerts.ts'
import { buildServer } from '../src/server.ts'
import { mirrorOf } from '../src/status.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(async () => {
  await store.db.exec('truncate observations, alerts, subscriptions, deliveries, seen_alerts')
  store.forget('looks')
})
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
  return { at, digest: await store.saveObservation('mainnet', at, { at, laps, prices: {}, problems: [], ...more }) }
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
  // The watcher hangs, so the newest look still says no. It is too old to go by.
  const unsure = { ...open, detail: { ...open.detail, now: 'unknown' } }
  const real = async () => (await incidents()).map(shownAlert).filter(i => i.network === 'mainnet')
  later(600)
  await halley.look()
  expect(await real()).toMatchObject([unsure])
  // New looks that tell us nothing are no better. It stays open, with all we knew.
  for (let n = 0; n < 3; n++) {
    later(60)
    await look(0, [lap('unknown')])
    await halley.look()
  }
  expect(await real()).toMatchObject([unsure])
})

it('does not reach back past a look in which it got home', async () => {
  const no = lap('unavailable', GONE)
  await look(180, [no])
  await look(120, [lap('healthy')])
  const began = await look(60, [no])
  const last = await look(0, [no])
  const bad = { first: { observation: began.digest }, last: { observation: last.digest } }
  expect((await watching()).routes).toMatchObject([{ confirmed: 'bad', bad }])
})

it('does not add up looks with a long gap between them', async () => {
  const no = lap('unavailable', GONE)
  await look(4 * 3_600, [no])
  await look(0, [no])
  expect((await watching()).routes).toMatchObject([{ now: 'unavailable', confirmed: 'unknown', bad: null }])
  later(60)
  const began = { at: new Date(Date.now() - 60_000).toISOString() }
  await look(0, [no])
  const [way] = (await watching()).routes
  expect(way).toMatchObject({ confirmed: 'bad' })
  expect(Math.abs(Date.parse(way!.bad!.first.at) - Date.parse(began.at))).toBeLessThan(5_000) // not four hours ago
})

/** One way at three sizes, smallest first. */
const sizes = (...states: PaperState[]) =>
  states.map((state, i) => lap(state, { amount: `${10 ** i}0000000`, ...(['healthy', 'unknown'].includes(state) ? {} : FELL) }))
const [FITS, FULL] = [sizes('healthy', 'healthy', 'unsafe_under_policy'), sizes('healthy', 'unsafe_under_policy', 'unsafe_under_policy')]
/** The same look every hour, for the day that ends two minutes ago. */
const aDayOf = async (laps: object[]) => {
  for (let hours = 24; hours > 0; hours--) await look(hours * 3_600, laps)
  for (const ago of [180, 120]) await look(ago, laps)
}
const FROZEN = FULL.map(l => (l.state === 'healthy' ? l : { ...l, state: 'unavailable', reason: 'frozen', why: 'the pool is frozen' }))
const limits = async () => (await watching()).routes.map(r => r.limit)

it('calls it a limit when a way was always too small for that much, and an incident when it used to be big enough', async () => {
  const halley = alerter()
  await aDayOf(FITS)
  await look(60, FITS)
  await halley.look()
  expect([await limits(), await incidents()]).toEqual([[false, false, true], []])
  // Ten dollars got home until now, so this is news.
  await look(1, FULL)
  await look(0, FULL)
  await halley.look()
  expect(await limits()).toEqual([false, false, true])
  expect(await incidents()).toMatchObject([{ size: '100000000', severity: 'would stop' }])
  // The smallest amount stops as well: now the whole way is broken, at every size.
  later(60)
  for (const ago of [1, 0]) await look(ago, sizes('unavailable', 'unavailable', 'unavailable'))
  await halley.look()
  expect([await limits(), (await incidents()).length]).toEqual([[false, false, false], 3])
})

it('does not call it a limit before it has watched for most of a day, and says that it cannot tell yet', async () => {
  const halley = alerter()
  for (const ago of [180, 120, 60, 0]) await look(ago, FULL)
  await halley.look()
  expect([await limits(), await incidents()]).toEqual([[false, null, null], []])
  // Hours in which we could not tell, or in which it was frozen, are not hours in which it was too small.
  await store.db.exec('truncate observations')
  store.forget('looks')
  for (let hours = 24; hours > 0; hours--)
    await look(hours * 3_600, hours > 18 ? FULL : hours > 15 ? sizes('healthy', 'unknown', 'unknown') : FROZEN)
  for (const ago of [180, 120, 60, 0]) await look(ago, FULL)
  expect(await limits()).toEqual([false, null, null])
  await store.db.exec('truncate observations')
  store.forget('looks')
  await aDayOf(FULL)
  for (const ago of [60, 0]) await look(ago, FULL)
  expect(await limits()).toEqual([false, true, true])
})

it('remembers what got home while nobody asked, and reads a day of looks only when it must', async () => {
  const read = vi.spyOn(store, 'lately')
  await look(0, sizes('healthy', 'healthy'))
  expect(await limits()).toEqual([false, false])
  // For more than a day nobody opens the page. Ten dollars got home until just before the end of it.
  later(90_000)
  for (let n = 30; n > 11; n--) await look(n * 60, sizes('healthy', 'healthy'))
  for (let n = 11; n >= 0; n--) await look(n * 60, sizes('healthy', 'unsafe_under_policy'))
  expect(await limits()).toEqual([false, false])
  expect(read).toHaveBeenCalledTimes(2)
  await alerter().look() // it shares what is known
  expect(read).toHaveBeenCalledTimes(2)
  read.mockRestore()
})

it('ends nothing while we cannot tell if less still gets home', async () => {
  const halley = alerter()
  for (const ago of [240, 180, 120]) await look(ago, sizes('healthy', 'healthy', 'healthy'))
  const dead = sizes('unavailable', 'unavailable', 'unavailable')
  for (const ago of [60, 0]) await look(ago, dead)
  await halley.look()
  later(90_000)
  await aDayOf(dead)
  for (const ago of [60, 0]) await look(ago, dead)
  await halley.look()
  const before = await incidents()
  expect(before).toHaveLength(3)
  for (let n = 0; n < 3; n++) {
    later(60)
    await look(0, sizes('unknown', 'unavailable', 'unavailable'))
    await halley.look()
  }
  expect(await limits()).toEqual([false, null, null])
  const now = await incidents()
  expect(now.map(i => i.id).sort()).toEqual(before.map(i => i.id).sort())
  expect(now.map(i => i.detail.now).sort()).toEqual(['unavailable', 'unavailable', 'unknown'])
})

it('never takes a frozen way for a small one, however long it is frozen', async () => {
  const halley = alerter()
  await aDayOf(FROZEN)
  for (const ago of [60, 0]) await look(ago, FROZEN)
  await halley.look()
  expect([await limits(), (await incidents()).length]).toEqual([[false, false, false], 2])
})

it('closes an incident as a limit after a day in which that much never got home', async () => {
  const halley = alerter()
  for (const ago of [240, 180, 120]) await look(ago, sizes('healthy', 'healthy'))
  const full = sizes('healthy', 'unsafe_under_policy')
  for (const ago of [60, 0]) await look(ago, full)
  await halley.look()
  expect(await incidents()).toHaveLength(1)
  later(87_000)
  await aDayOf(full)
  for (const ago of [60, 0]) await look(ago, full)
  await halley.look()
  expect(await incidents()).toEqual([])
  const [ended] = await incidents(false)
  expect(ended).toMatchObject({ size: '100000000', detail: { limit: true, ...FELL } })
  // The website says for how much of the day it was so. Less than that got home all the time.
  const [ten, hundred] = (await watching()).routes
  expect(ten!.hoursTooMuch).toBe(0)
  expect(hundred!.hoursTooMuch).toBeGreaterThanOrEqual(20)
  expect(hundred!.hoursTooMuch).toBeLessThanOrEqual(24)
  // Whoever hears that it is closed also hears that it did not get better, and nothing about "always": it was fine before.
  expect(ended!.detail.outcome).toMatch(/^this did not get better. We have not seen \$10 get home this way for a whole day/)
})

it('lists an incident that is still open first, even after fifty newer ones', async () => {
  const add = (key: string, hoursAgo: number, over: boolean) =>
    store.db.query(
      `insert into alerts (id, key, network, place, severity, title, detail, opened_at, closed_at)
       values (gen_random_uuid(), $1, 'mainnet', 'p', 'would stop', $1, '{}', now() - make_interval(hours => $2), case when $3 then now() end)`,
      [key, hoursAgo, over],
    )
  await add('still open', 100, false)
  for (let n = 1; n <= 50; n++) await add(`over ${n}`, n, true)
  const alerts = { key: generateKeyPairSync('ed25519').privateKey }
  const site = await buildServer({ ...settings(), alerts, addresses: () => null, wake: () => {} })
  const listed = await new Halley(await site.listen({ port: 0, host: '127.0.0.1' })).openFirst()
  expect([listed.length, listed[0]!.key, listed[1]!.key]).toEqual([51, 'still open', 'over 1'])
  await site.close()
})

it('says "we would not trust it" about an offer that is too good', async () => {
  const halley = alerter()
  const rich = { stoppedAt: 'Soroswap', reason: 'too_good', why: 'it offers 40.00% more than is fair, which is suspicious' } as const
  for (const ago of [60, 0]) await look(ago, [lap('unsafe_under_policy', rich)])
  await halley.look()
  expect(await incidents()).toMatchObject([
    { severity: 'warning', title: 'We would not trust $1 to "Three currencies". Soroswap offers too much', detail: { why: rich.why } },
  ])
})

it('opens an incident when Stellar itself stops, and when USDC slips, and still sees', async () => {
  const halley = alerter()
  const priced = (usd: string) => ({ prices: { USDC: { usd, used: [], rejected: [] } }, ledgers: { from: 1, to: 1 } })
  for (const ago of [240, 180, 120]) await look(ago, [lap('healthy')], priced('100000000000000'))
  await halley.look()
  expect(await incidents()).toEqual([])
  for (const ago of [60, 0]) await look(ago, [lap('healthy')], priced('90000000000000'))
  await halley.look()
  expect(await incidents()).toMatchObject([
    {
      key: 'mainnet/USDC',
      severity: 'warning',
      detail: { why: 'one USDC was worth $0.9000', first: { why: 'one USDC was worth $0.9000' } },
    },
  ])
  later(300)
  const why = 'Stellar has closed no ledger since 13:20:05 UTC'
  const stopped = { stopped: { ledger: 1, closedAt: '2026-12-25T13:20:05Z' }, problems: [why] }
  for (const ago of [120, 60, 0]) await look(ago, [lap('unknown')], stopped)
  await halley.look()
  expect(await watching()).toMatchObject({ current: true, stellar: { confirmed: 'bad' }, dollar: { confirmed: 'unknown' } })
  // Not "lost sight": we see very well. About USDC we cannot tell for now, so that one stays open.
  expect((await incidents()).map(i => [i.key, i.severity, i.detail.why, i.detail.now]).sort()).toEqual([
    ['mainnet/USDC', 'warning', 'one USDC was worth $0.9000', 'unknown'],
    ['mainnet/ledgers', 'stopped', why, 'unavailable'],
  ])
})
