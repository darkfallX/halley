import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { type RunRow, type Store, openStore } from '@orbit/db'
import { canonical } from '@orbit/domain'
import { sealBundle } from '@orbit/evidence'
import { LEGS, verifyOrbit } from '@orbit/full-orbit'
import { type Chain, Refused } from '@orbit/stellar'
import { conduct, dollarAccount, dollarFor } from '../src/orbits.ts'
import { buildServer } from '../src/server.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() => store.db.exec('truncate experiments, crossings, runs, steps, attempts, events, outbox, leases, sessions'))
afterAll(() => store.close())

const manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const evidenceKey = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const keys = { sponsor: Keypair.random(), evidence: privateKey }
const registry = { health: 1, measured_ledger: 90, expires_ledger: 900, digest: randomBytes(32) }
const chain = { read: async () => ({ ...registry }), ledger: async () => 100 } as unknown as Chain
const signedFiles = (id: string, name: string, report: object) =>
  sealBundle({ runId: id, network: 'testnet' }, { [name]: canonical(report) }, privateKey)

/** Does the legs' work at once: `stops` is the leg where the dollar is lost. */
function worker(o: { stops?: string; after?: (leg: string) => void | Promise<void> } = {}) {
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
        problem: good ? null : 'it broke',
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
