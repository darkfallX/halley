import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { Conflict, openStore, type RunRequest, type Store } from '../src/index.ts'

const request: RunRequest = {
  network: 'testnet',
  actor: 'judge',
  idempotencyKey: 'k1',
  route: 'R01',
  params: { atoms: '10000000' },
  steps: ['out', 'home'],
}
let store: Store
// Starting PostgreSQL is slow, so the tests share one and empty it each time.
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() =>
  store.db.exec(
    'truncate rounds, experiments, crossings, stamps, runs, steps, attempts, events, outbox, leases, sessions, observations, chain_events, event_progress, event_gaps, vouchers, closed_tabs, payment_memory',
  ),
)
afterAll(() => store.close())

async function toAuthorized(s: Store, id: string, seq: number) {
  for (const state of ['OBSERVED', 'QUOTED', 'SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const)
    await s.moveStep(id, seq, state)
}
const attempt = (hash: string, generation = 1) => ({ network: 'testnet', hash, source: 'GSOURCE', generation, validUntil: 100 })

it('gives the same run back for a repeated request', async () => {
  const both = await Promise.all([store.createRun('a', request), store.createRun('b', request)])
  expect(new Set(both.map(r => r.id)).size).toBe(1)
  expect(both.filter(r => r.created)).toHaveLength(1)
  await expect(store.createRun('c', { ...request, params: { atoms: '2' } })).rejects.toThrow(Conflict)
  expect((await store.createRun('d', { ...request, actor: 'someone else' })).created).toBe(true)
})

it('saves a state change and its event together, or neither', async () => {
  await store.createRun('a', request)
  await store.moveRun('a', 'VALIDATING')
  await expect(store.moveRun('a', 'COMPLETED')).rejects.toThrow(Conflict)
  expect(await store.runState('a')).toBe('VALIDATING')
  expect((await store.events('a')).map(e => [e.seq, e.kind])).toEqual([
    [0, 'run.requested'],
    [1, 'run.state'],
  ])
  expect(await store.events('a', 0)).toHaveLength(1)
})

it('never opens a second transaction while the first might still land', async () => {
  await store.createRun('a', request)
  await store.lease('GSOURCE', 'worker-1', 60)
  await toAuthorized(store, 'a', 0)
  await store.recordAttempt('a', 0, attempt('h1'))
  await expect(store.recordAttempt('a', 0, attempt('h2'))).rejects.toThrow(Conflict)
  await store.moveStep('a', 0, 'UNKNOWN_SUBMISSION')
  await expect(store.recordAttempt('a', 0, attempt('h2'))).rejects.toThrow(Conflict)
  await store.settleAttempt('a', 0, 'h1', 'success', 7)
  await expect(store.settleAttempt('a', 0, 'h1', 'failed')).rejects.toThrow(Conflict)
})

it('blocks a worker whose lease was taken over', async () => {
  await store.createRun('a', request)
  await toAuthorized(store, 'a', 0)
  expect(await store.lease('GSOURCE', 'old', 60)).toBe(1)
  expect(await store.lease('GSOURCE', 'new', 60)).toBeNull()
  await store.db.exec(`update leases set expires_at = now() - interval '1 second'`)
  expect(await store.lease('GSOURCE', 'new', 60)).toBe(2)
  await expect(store.recordAttempt('a', 0, attempt('h1', 1))).rejects.toThrow('no longer controls')
  await store.recordAttempt('a', 0, attempt('h1', 2))
})

it('remembers an unfinished transaction after a restart', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orbit-'))
  try {
    const first = await openStore(folder)
    await first.createRun('a', request)
    await first.lease('GSOURCE', 'w', 60)
    await toAuthorized(first, 'a', 0)
    await first.recordAttempt('a', 0, attempt('h1'))
    await first.close()
    const second = await openStore(folder)
    expect((await second.openAttempts('testnet')).map(a => a.tx_hash)).toEqual(['h1'])
    expect(await second.createRun('z', request)).toEqual({ id: 'a', created: false })
    await second.close()
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 60_000)

it('hands each waiting run to one worker only', async () => {
  await store.createRun('a', request)
  await store.createRun('b', { ...request, idempotencyKey: 'k2' })
  const claimed = await Promise.all([store.claimRun(['R01']), store.claimRun(['R01']), store.claimRun(['R01'])])
  expect(claimed.map(r => r?.id).sort()).toEqual(['a', 'b', undefined])
  expect((await store.interruptedRuns()).map(r => r.id).sort()).toEqual(['a', 'b'])
})

it('announces events a crash left unannounced', async () => {
  await store.createRun('a', request)
  await store.db.exec('update outbox set delivered_at = null')
  const heard: string[] = []
  store.changes.on('a', () => heard.push('a'))
  await store.deliver()
  await store.deliver()
  expect(heard).toEqual(['a'])
})

it('keeps what the watcher saw, without repeats and with its gaps', async () => {
  const event = { id: 'e1', ledger: 10, ledgerClosedAt: '2026-12-23T13:00:00Z', contractId: 'C', txHash: 't', topic: ['a'], value: 'v' }
  expect(await store.nextLedger('mainnet')).toBeNull()
  await store.saveEvents('mainnet', [event], 12, null)
  await store.saveEvents('mainnet', [event, { ...event, id: 'e2' }], 11, { from: 3, to: 9 })
  expect(await store.nextLedger('mainnet')).toBe(12) // never goes backwards
  const first = await store.saveObservation('mainnet', '2026-12-23T13:00:00Z', { n: 1 })
  await store.saveObservation('mainnet', '2026-12-23T13:01:00Z', { n: 2 })
  expect(await store.watchSummary('mainnet')).toMatchObject({ looks: 2, events: 2, gaps: [{ from: 3, to: 9 }] })
  const seen = await store.observations<{ n: number }>('mainnet', 5)
  expect(seen.map(o => o.body.n)).toEqual([2, 1])
  expect(seen[1]!.digest).toBe(first)
})

it('can close a payment that was saved but never reached the network', async () => {
  await store.createRun('a', request)
  await store.lease('GSOURCE', 'worker-1', 60)
  await toAuthorized(store, 'a', 0)
  await store.recordAttempt('a', 0, attempt('h1'))
  await store.settleAttempt('a', 0, 'h1', 'expired')
  expect(await store.openAttempts('testnet')).toEqual([])
  expect((await store.run('a'))!.steps[0]!.state).toBe('EXPIRED')
})

it('takes only promises that are larger than the last one', async () => {
  expect(await store.saveVoucher('C1', 10n, 'a', 's1')).toBe(1)
  expect(await store.saveVoucher('C1', 20n, 'b', 's2')).toBe(2)
  for (const total of [20n, 5n]) await expect(store.saveVoucher('C1', total, 'c', 's')).rejects.toThrow('not larger')
  await store.saveVoucher('C2', 5n, 'a', 's')
  expect((await store.vouchers('C1')).map(v => [v.n, v.total])).toEqual([
    [1, '10'],
    [2, '20'],
  ])
  expect(await store.openTabs(10)).toEqual([])
  await store.db.exec("update vouchers set created_at = now() - interval '11 minutes' where channel = 'C1'")
  expect(await store.openTabs(10)).toEqual(['C1'])
  await store.closedTab('C1')
  expect(await store.openTabs(10)).toEqual([])
})

it('gives a payment library a memory that two requests cannot both win', async () => {
  const shelf = store.shelf()
  const claim = () =>
    shelf.update('used', now =>
      now ? { op: 'noop' as const, result: false } : { op: 'set' as const, value: { used: true }, result: true },
    )
  expect((await Promise.all([claim(), claim(), claim()])).filter(Boolean)).toHaveLength(1)
  expect(await shelf.get('used')).toEqual({ used: true })
  await shelf.put('used', 'text')
  expect(await shelf.get('used')).toBe('text')
  await shelf.delete('used')
  expect(await shelf.get('used')).toBeNull()
})

const terms = { title: 'x', amount: '10' }
const offers = [
  { place: 'a', code: 14, atLeast: null },
  { place: 'b', code: 0, atLeast: '9' },
]
async function offered(id = '00000000-0000-4000-8000-000000000001') {
  await store.createSession('me', 'token', 2, 10)
  await store.plans.create({ id, actor: 'me', key: 'k', terms, session: 'me' })
  expect((await store.plans.claim())!.id).toBe(id)
  await store.plans.offer(id, offers, true)
  return { id, digest: (await store.plans.get(id))!.offer_digest! }
}
it('approves only what was offered, and uses an approval once', async () => {
  const { id, digest } = await offered()
  await expect(store.plans.execute(id, 'me')).rejects.toThrow('no approval')
  await expect(store.plans.approve(id, 'someone else', { digest, place: 'b' }, 60)).rejects.toThrow('not a plan of yours')
  await expect(store.plans.approve(id, 'me', { digest: 'old', place: 'b' }, 60)).rejects.toThrow('not what this plan offers')
  await expect(store.plans.approve(id, 'me', { digest, place: 'a' }, 60)).rejects.toThrow('does not allow')
  await store.plans.approve(id, 'me', { digest, place: 'b' }, -1)
  await expect(store.plans.execute(id, 'me')).rejects.toThrow('expired')
  await store.plans.approve(id, 'me', { digest, place: 'b' }, 60)
  await expect(store.plans.execute(id, 'someone else')).rejects.toThrow(Conflict)
  const both = await Promise.allSettled([store.plans.execute(id, 'me'), store.plans.execute(id, 'me')])
  expect(both.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(await store.plans.choice(id)).toMatchObject({ place: 'b', atLeast: '9' })
  expect(await store.plans.stopWaiting(id)).toBe(false)
})
it('gives up waiting without trading, and drops a plan that a stopped worker left', async () => {
  const { id, digest } = await offered()
  await store.plans.approve(id, 'me', { digest, place: 'b' }, 60)
  expect(await store.plans.stopWaiting(id)).toBe(true)
  await expect(store.plans.execute(id, 'me')).rejects.toThrow(Conflict)
  expect(await store.plans.choice(id)).toBe(null)
  expect(await store.dropInterruptedExperiments()).toBe(1)
})
it('keeps the same plan for a repeated request, and keeps plans away from the experiment worker', async () => {
  await store.createSession('me', 'token', 2, 10)
  const make = (id: string, t = terms) => store.plans.create({ id, actor: 'me', key: 'k', terms: t, session: 'me' })
  const first = '00000000-0000-4000-8000-000000000001'
  expect([await make(first), await make('00000000-0000-4000-8000-000000000002')]).toEqual([
    { id: first, created: true },
    { id: first, created: false },
  ])
  await expect(make('00000000-0000-4000-8000-000000000003', { ...terms, amount: '11' })).rejects.toThrow(Conflict)
  expect((await store.session('token'))!.runs_left).toBe(1)
  expect(await store.claimExperiment()).toBe(null)
})

it('lists the parts of a larger run, and does not count them as new visitors', async () => {
  await store.createRun('whole', { ...request, route: 'R10' })
  await store.createRun('part', { ...request, actor: 'orbit:whole', idempotencyKey: 'exchange', route: 'R02', parent: 'whole' })
  await store.plans.create({ id: '00000000-0000-4000-8000-000000000001', actor: 'orbit:whole', key: 'lab', terms, parent: 'whole' })
  expect((await store.partsOf('whole')).map(p => [p.name, p.kind, p.state]).sort()).toEqual([
    ['exchange', 'run', 'REQUESTED'],
    ['lab', 'plan', 'waiting'],
  ])
  expect([await store.runsWaiting(['R02']), await store.runsToday(['R02']), (await store.plans.counts()).waiting]).toEqual([0, 0, 0])
  expect((await store.plans.claim())!.unattended).toBe(true)
})
it('cancels what has not started, and never what is on its way', async () => {
  await store.createRun('a', request)
  expect(await store.cancelRun('a', 'someone else')).toBe(null)
  expect(await store.cancelRun('a', 'judge')).toBe('closed')
  expect([await store.runState('a'), await store.claimRun(['R01']), await store.cancelRun('a', 'judge')]).toEqual(['BLOCKED', null, null])
  await store.createRun('b', { ...request, idempotencyKey: 'k2' })
  await store.claimRun(['R01'])
  expect(await store.cancelRun('b', 'judge')).toBe(null)
  await store.createRun('c', { ...request, idempotencyKey: 'k3', route: 'R10' })
  await store.claimRun(['R10'])
  expect([await store.cancelRun('c', 'judge'), (await store.run('c'))!.cancelled, await store.runState('c')]).toEqual([
    'starts nothing more',
    true,
    'VALIDATING',
  ])
})

it('lists the laps whose dollar may still be away, and adds a step only when nothing is in the air', async () => {
  type End = 'RECOVERY_REQUIRED' | 'PARTIAL' | 'FAILED'
  const end = async (id: string, state: End, leftOver: string | null, label: object = { label: id }) => {
    await store.createRun(id, { ...request, idempotencyKey: id })
    await store.claimRun(['R01'])
    await store.moveRun(id, 'PLANNED', label as Record<string, unknown>)
    for (const to of ['READY', 'RUNNING', 'RECONCILING', state] as const) await store.moveRun(id, to)
    if (leftOver) await store.saveResult(id, { accounting: { leftOver } }, {})
  }
  await end('dropped', 'RECOVERY_REQUIRED', null)
  await end('refused on the way home', 'PARTIAL', '9930000')
  await end('home, but late', 'PARTIAL', '0')
  await end('nobody knows the account', 'RECOVERY_REQUIRED', null, {})
  await end('long ago', 'RECOVERY_REQUIRED', null)
  await store.db.exec(`update events set created_at = now() - interval '25 hours' where run_id = 'long ago'`)
  await end('never left', 'FAILED', '0')
  await end('left, but we did not see it', 'FAILED', '9930000')
  expect(await store.strandedLaps()).toEqual(['dropped', 'refused on the way home', 'left, but we did not see it'])
  for (const id of ['refused on the way home', 'left, but we did not see it']) await store.note(id, 'lap.home', {})
  expect(await store.strandedLaps()).toEqual(['dropped'])

  await store.lease('GSOURCE', 'dropped', 60)
  await toAuthorized(store, 'dropped', 1)
  await store.recordAttempt('dropped', 1, attempt('h1'))
  await expect(store.addStep('dropped', 'home late')).rejects.toThrow('may still land')
  await store.settleAttempt('dropped', 1, 'h1', 'expired')
  expect(await store.addStep('dropped', 'home late')).toBe(2)
  expect((await store.run('dropped'))!.steps.at(-1)).toEqual({ name: 'home late', state: 'PENDING' })
})

it('goes by what was sent and what landed, not by what a report said before that, and keeps its details as long', async () => {
  const id = 'landed after its receipt'
  await store.createRun(id, { ...request, idempotencyKey: id })
  await store.claimRun(['R01'])
  await store.moveRun(id, 'PLANNED', { label: id })
  for (const to of ['READY', 'RUNNING'] as const) await store.moveRun(id, to)
  const generation = (await store.lease(id, id, 60))!
  await toAuthorized(store, id, 0)
  await store.recordAttempt(id, 0, { ...attempt('out of it'), source: id, generation })
  for (const to of ['RECONCILING', 'FAILED'] as const) await store.moveRun(id, to)
  // Nothing had left when this was signed.
  await store.saveResult(id, { accounting: { leftOver: '0' } }, { 'events.ndjson': '' })
  const away = async () => (await store.strandedLaps()).includes(id)
  const daysPass = () =>
    store.db.exec(`update runs set created_at = created_at - interval '3 days' where id = '${id}';
      update events set created_at = created_at - interval '3 days' where run_id = '${id}'`)

  // While a payment may still land, no time is too long.
  await daysPass()
  expect(await away()).toBe(true)
  await store.settleAttempt(id, 0, 'out of it', 'success', 7)
  expect(await away()).toBe(true)
  await store.tidy()
  expect((await store.run(id))!.steps[0]).toMatchObject({ state: 'CONFIRMED' })
  expect(await store.addStep(id, 'home late')).toBe(2)
  await toAuthorized(store, id, 2)
  await store.recordAttempt(id, 2, { ...attempt('home at last'), source: id, generation })
  await store.settleAttempt(id, 2, 'home at last', 'success', 8)
  expect(await away()).toBe(false)
})

it('gives a dollar up a day after the last thing we learned about it', async () => {
  const id = 'given up'
  await store.createRun(id, { ...request, idempotencyKey: id })
  await store.claimRun(['R01'])
  await store.moveRun(id, 'PLANNED', { label: id })
  for (const to of ['READY', 'RUNNING', 'RECONCILING', 'RECOVERY_REQUIRED'] as const) await store.moveRun(id, to)
  // The computer was off for days, so nobody has tried yet.
  await store.db.exec(`update runs set created_at = now() - interval '5 days' where id = '${id}'`)
  expect(await store.strandedLaps()).toContain(id)
  await store.db.exec(`update events set created_at = now() - interval '25 hours' where run_id = '${id}'`)
  expect(await store.strandedLaps()).not.toContain(id)
})
