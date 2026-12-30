import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { type RunRow, type Store, openStore } from '@orbit/db'
import { canonical } from '@orbit/domain'
import { sealBundle } from '@orbit/evidence'
import { LEGS, verifyOrbit } from '@orbit/full-orbit'
import { OUR_SIDE } from '@orbit/sdk'
import { type Chain, Refused } from '@orbit/stellar'
import { PUBLIC_ORBIT, orbitSignals, orbitStatistics, scheduleOrbit, slotAt } from '../src/long-way.ts'
import { conduct, dollarAccount, dollarFor } from '../src/orbits.ts'
import { buildServer } from '../src/server.ts'
import { statusOf } from '../src/status.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(async () => {
  await store.db.exec('truncate experiments, crossings, stamps, runs, steps, attempts, events, outbox, leases, sessions')
  store.forget('runs')
})
afterAll(() => store.close())

const manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const evidenceKey = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const keys = { sponsor: Keypair.random(), evidence: privateKey }
const registry = { health: 1, measured_ledger: 90, expires_ledger: 900, digest: randomBytes(32) }
const chain = { read: async () => ({ ...registry }), ledger: async () => 100 } as unknown as Chain
const signedFiles = (id: string, name: string, report: object) =>
  sealBundle({ runId: id, network: 'testnet' }, { [name]: canonical(report) }, privateKey)

/** Does the legs' work at once: `stops` is the leg where the dollar is lost, by its app or by us. */
function worker(o: { stops?: string; ours?: boolean; after?: (leg: string) => void | Promise<void> } = {}) {
  const started: string[] = []
  const brought: Record<string, string> = {}
  let busy: Promise<void> = Promise.resolve()
  const work = async () => {
    for (
      let run = await store.claimRun(['R01', ...LEGS.map(l => l.route)]);
      run;
      run = await store.claimRun(['R01', ...LEGS.map(l => l.route)])
    ) {
      const leg = LEGS.find(l => l.route === run!.route)!
      started.push(leg.id)
      const dollar = dollarFor(keys.sponsor, run)
      if (dollar) brought[leg.id] = `${dollar.atoms}`
      const arrived = dollar && (dollar.atoms || 10_000_000n)
      const good = leg.id !== o.stops
      const state = good ? ('COMPLETED' as const) : ('PARTIAL' as const)
      for (const to of ['PLANNED', 'READY', 'RUNNING', 'RECONCILING', state] as const) await store.moveRun(run.id, to)
      const trip = {
        state,
        name: leg.name,
        missing: [],
        problem: good ? null : `${o.ours ? OUR_SIDE : ''}it broke`,
        steps: [],
        dollar: dollar && {
          account: dollar.account.publicKey(),
          arrived: `${arrived}`,
          left: good ? `${arrived! - 1n}` : null,
          setAside: '0',
        },
      }
      const lap = { state, legs: [], refusal: null, stoppedAt: null }
      await store.saveResult(
        run.id,
        leg.route === 'R01' ? lap : trip,
        signedFiles(run.id, leg.route === 'R01' ? 'report.json' : 'journey.json', leg.route === 'R01' ? lap : trip),
      )
      await o.after?.(leg.id)
    }
    for (let plan = await store.plans.claim(); plan; plan = await store.plans.claim()) {
      const report = { state: 'as expected', timeline: [], problem: null }
      await store.finishExperiment(plan.id, 'as expected', report, signedFiles(plan.id, 'experiment.json', report))
    }
  }
  return { wake: () => void (busy = busy.then(work)), started, brought }
}
const begin = async () => {
  const id = randomUUID()
  await store.createRun(id, { network: 'testnet', actor: 'me', idempotencyKey: id, route: 'R10', params: {}, steps: LEGS.map(l => l.id) })
  return (await store.claimRun(['R10']))!
}
const options = { chain, manifest, keys, stopping: () => false, pause: 5, waitForNews: 0, waitForReceipt: 50 }
const reported = async (run: RunRow) =>
  (await store.run(run.id))!.report as {
    state: string
    counts: object
    dollar: { ended: string | null; stoppedAt: string | null } | null
    legs: { result: string; why: string }[]
  }

it('sends one dollar through four trips, runs the rest beside it, and signs the whole', async () => {
  const run = await begin()
  const w = worker()
  await conduct(run, { ...options, store, wake: w.wake })
  expect(w.started.filter(id => LEGS.find(l => l.id === id)!.carries)).toEqual(['exchange', 'choose', 'lend', 'cross'])
  expect(w.brought).toEqual({ exchange: '0', choose: '9999999', lend: '9999998', cross: '9999997' })
  expect(await reported(run)).toMatchObject({
    state: 'COMPLETED',
    counts: { eligible: 12, attempted: 12, completed: 12 },
    dollar: { ended: '9999996', stoppedAt: null },
    health: { good: true },
  })
  expect((await store.run(run.id))!.steps.every(s => s.state === 'CHECKED')).toBe(true)

  const app = await buildServer({ store, addresses: () => manifest, wake: () => {}, readyAccounts: () => 0, everyMinutes: null })
  const about = (await app.inject(`/v1/evidence/${run.id}`)).json()
  expect([about.name, about.state, about.parts.length, about.parts.every((p: { signed: string }) => p.signed)]).toEqual([
    'R10',
    'COMPLETED',
    12,
    true,
  ])
  const files = (await app.inject(`/v1/evidence/${run.id}/bundle`)).json()
  expect((await verifyOrbit(files, evidenceKey, async () => [])).filter(r => r.verdict !== 'verified')).toEqual([])
  expect((await app.inject(`/v1/evidence/${about.parts[0].id}`)).json().signed).toBe(about.parts[0].signed)
  expect((await app.inject(`/v1/evidence/${randomUUID()}`)).statusCode).toBe(404)
  await app.close()
}, 30_000)

it('stops the dollar where it was lost, and lets everything else finish', async () => {
  const run = await begin()
  const w = worker({ stops: 'choose' })
  await conduct(run, { ...options, store, wake: w.wake })
  expect(await reported(run)).toMatchObject({
    state: 'PARTIAL',
    counts: { attempted: 10, completed: 9 },
    dollar: { ended: null, stoppedAt: 'choose' },
  })
  expect(w.started).not.toContain('lend')
})

it('starts nothing while the public dollar has stopped, or when nobody can tell', async () => {
  for (const [read, why] of [
    [async () => ({ ...registry, health: 2 }), 'has stopped'],
    [async () => ({ ...registry, expires_ledger: 99 }), 'too old'],
    [async () => null, 'no public lap'],
    [async () => Promise.reject(new Refused('x')), 'could not read'],
  ] as const) {
    const run = await begin()
    const w = worker()
    await conduct(run, { ...options, store, chain: { ...chain, read } as never, wake: w.wake })
    const report = await reported(run)
    expect([report.state, w.started]).toEqual(['BLOCKED', []])
    expect(report.legs[0]!.why).toContain(why)
  }
})

it('starts nothing more once cancelled', async () => {
  const run = await begin()
  const w = worker({ after: async leg => void (leg === 'exchange' && (await store.cancelRun(run.id, 'me'))) })
  await conduct(run, { ...options, store, wake: w.wake })
  const report = await reported(run)
  expect([report.state, w.started.includes('choose'), report.legs[1]!.why]).toEqual(['PARTIAL', false, 'the orbit was cancelled'])
})

it('goes on after a restart without starting any leg twice', async () => {
  const run = await begin()
  let stopped = false
  const w = worker({ after: leg => void (leg === 'exchange' && (stopped = true)) })
  await conduct(run, { ...options, store, wake: w.wake, stopping: () => stopped })
  expect(await store.runState(run.id)).toBe('RUNNING')
  const second = worker()
  await conduct((await store.run(run.id))!, { ...options, store, wake: second.wake })
  expect(await reported(run)).toMatchObject({ state: 'COMPLETED', counts: { completed: 12 } })
  const all = [...w.started, ...second.started]
  expect(all.length).toBe(new Set(all).size)
  // Worked out again from the orbit's number, so the new worker holds the same account.
  expect(dollarAccount(keys.sponsor, run.id).publicKey()).toBe(dollarAccount(keys.sponsor, run.id).publicKey())
  expect(dollarAccount(keys.sponsor, 'another').publicKey()).not.toBe(dollarAccount(keys.sponsor, run.id).publicKey())
})

const HOUR = 3_600_000
const today = (time: string) => Date.parse(`2026-12-25T${time}Z`)
/** One of our own scheduled orbits, flown to its end, that set off so many hours ago. */
async function flown(hoursAgo: number, o: { stops?: string; ours?: boolean } = {}) {
  const { began } = slotAt(Date.now(), 60)
  expect(await scheduleOrbit(store, 60, began - Math.ceil(hoursAgo) * HOUR)).toBe(true)
  const run = (await store.claimRun(['R10']))!
  await conduct(run, { ...options, store, wake: worker(o).wake })
  await store.db.query(`update runs set created_at = now() - $2 * interval '1 hour' where id = $1`, [run.id, hoursAgo])
  store.forget('runs')
  return run.id
}

it('sends one orbit in each slot, half way between two laps, however often it is asked', async () => {
  expect(slotAt(today('10:02:29'), 60)).toMatchObject({ n: slotAt(today('09:30:00'), 60).n, next: today('10:02:30') })
  expect(slotAt(today('10:02:30'), 60)).toMatchObject({ began: today('10:02:30'), next: today('11:02:30'), inTime: true })
  const send = (time: string) => scheduleOrbit(store, 60, today(time))
  expect(await send('09:40:00')).toBe(false) // it only just started, and this slot is long under way
  expect(await Promise.all(['10:02:30', '10:02:35', '10:07:00'].map(send))).toEqual([true, false, false])
  expect(await send('10:08:00')).toBe(false)
  expect(await send('11:03:00')).toBe(true)
  expect((await store.latestRuns(PUBLIC_ORBIT, 9)).map(r => r.route)).toEqual(['R10', 'R10'])
  await store.hold('R01', randomUUID(), 'money is missing')
  expect(await send('12:03:00')).toBe(false)
  await store.resume('R01')
})

it('leaves visitors all of their own orbits, and shows them ours', async () => {
  const limits = { orbitsPerDay: 1, orbitsWaiting: 9 }
  const app = await buildServer({
    store,
    addresses: () => manifest,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: null,
    orbitMinutes: 60,
    limits,
  })
  const id = await flown(2)
  const token = (await app.inject({ method: 'POST', url: '/v1/sessions' })).json().token
  const start = (key: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/runs',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
      payload: { route: 'R10' },
    })
  expect([(await start('one-of-mine')).statusCode, (await start('and-another')).statusCode]).toEqual([202, 503])
  const { orbits } = (await app.inject('/v1/status')).json()
  expect(orbits).toMatchObject({ everyMinutes: 60, latest: [{ id, how: 'home', place: null, started: '10000000', ended: '9999996' }] })
  expect(Date.parse(orbits.next)).toBeGreaterThan(Date.now())
  expect((await app.inject(`/v1/runs/${id}`)).json()).toMatchObject({ public: true, state: 'COMPLETED' })
  await app.close()
})

it('opens an incident at the app that stopped the dollar, never for our own fault, and lets old news go', async () => {
  const look = async (upSeconds = 9e9) => {
    const found = orbitSignals(await store.latestRuns(PUBLIC_ORBIT, 24), { everyMinutes: 60, upSeconds })
    return Object.fromEntries(found.map(s => [s.key, s.good]))
  }
  const sight = 'halley/orbits'
  expect([await look(), await look(60)]).toEqual([{ [sight]: false }, { [sight]: null }]) // nothing yet, and too soon to say
  const lent = 'testnet/R10/lend'
  await flown(2, { stops: 'lend' })
  expect(await look()).toMatchObject({ [sight]: true, 'testnet/R10/choose': true, [lent]: false })
  expect(await look()).not.toHaveProperty('testnet/R10/cross') // the dollar never got there, so we cannot tell
  await flown(1, { stops: 'lend', ours: true })
  expect(await look()).toMatchObject({ [lent]: false }) // we dropped it ourselves, which is no news about Blend
  await flown(0)
  expect(await look()).toMatchObject({ [sight]: true, [lent]: true, 'testnet/R10/cross': true })
  await store.db.exec(`update runs set created_at = created_at - interval '3 hours'`)
  store.forget('runs')
  expect(await look()).toEqual({ [sight]: false })
  expect(orbitSignals(await store.latestRuns(PUBLIC_ORBIT, 24), { everyMinutes: null, upSeconds: 9e9 })).toEqual([])
})

it('counts every slot, and hides no orbit that did not get home', async () => {
  const [home, stopped, dropped] = [await flown(4), await flown(3, { stops: 'choose' }), await flown(2, { stops: 'cross', ours: true })]
  const { began } = slotAt(Date.now(), 60)
  // Four whole slots: one home, one stopped, one dropped by us, and one in which nothing of ours was running.
  for (const [id, slotsAgo] of [
    [home, 4],
    [stopped, 3],
    [dropped, 2],
  ] as const)
    await store.db.query('update runs set created_at = $2 where id = $1', [id, new Date(began - slotsAgo * HOUR + 5_000)])
  store.forget('runs')
  const from = began - 4 * HOUR
  const report = orbitStatistics(await store.runsSince(PUBLIC_ORBIT, new Date(from)), from, Date.now(), 60)
  expect(report).toMatchObject({ due: 4, dueAndHome: 1, started: 3, home: 1, stopped: 1, ourFault: 1, notSent: 0, travelling: 0 })
  expect(report.failures.map(f => [f.id, f.how, f.place])).toEqual([
    [stopped, 'stopped', "Soroswap, Aquarius and Stellar's exchange"],
    [dropped, 'our fault', "Circle's bridge to Arc"],
  ])
  expect(report.apps.map(a => [a.place, a.worked, a.stopped, a.dropped])).toEqual([
    ["Stellar's own exchange", 3, 0, 0],
    ["Soroswap, Aquarius and Stellar's exchange", 2, 1, 0],
    ['Blend', 2, 0, 0],
    ["Circle's bridge to Arc", 1, 0, 1],
    ['x402 and MPP', 3, 0, 0],
    ["OpenZeppelin's private token", 3, 0, 0],
    ["OpenZeppelin's smart accounts", 3, 0, 0],
    ["Stellar's asset controls", 3, 0, 0],
  ])
  expect((await statusOf({ store, everyMinutes: null, readyAccounts: () => 0 })).orbits).toMatchObject({ everyMinutes: null, next: null })
})
