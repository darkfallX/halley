import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { canonical } from '@orbit/domain'
import { type Store, openStore } from '../src/index.ts'

const DAY = 86_400_000
const look = (problems: string[]) => ({
  network: 'mainnet',
  kind: 'read-only',
  prices: { USDC: { usd: '1' } },
  issuers: {},
  laps: [{ route: 'R02', amount: '10000000', state: 'healthy' }],
  problems,
  inputs: [{ from: 'pool', sha256: 'aa' }],
})
const event = (id: string, at: number) => ({
  id,
  ledger: 1,
  ledgerClosedAt: new Date(at).toISOString(),
  contractId: 'C1',
  txHash: id,
  topic: ['swap'],
  value: 'v'.repeat(300),
})

it('lets go of old details, and changes no count, no receipt and no statistic', async () => {
  const store = await openStore()
  const now = Date.now()
  const id = randomUUID()
  await store.createRun(id, { network: 'testnet', actor: 'public-lap', idempotencyKey: '1', route: 'R01', params: {}, steps: ['out'] })
  await store.saveResult(id, { accounting: { networkFees: '1', principalDelta: '-1' } }, { 'events.ndjson': 'all of it' })
  for (const [days, problems] of [
    [9, ['no answer']],
    [4, []],
    [1, []],
  ] as const)
    await store.saveObservation('mainnet', new Date(now - days * DAY).toISOString(), look([...problems]))
  await store.saveEvents('mainnet', [event('a', now - 9 * DAY), event('b', now - 4 * DAY), event('c', now - DAY)], 7, null)

  const all = async () => ({
    seen: await store.watchSummary('mainnet'),
    running: await store.operations(new Date(now - 30 * DAY), 5, new Date(now)),
    receipt: await store.bundle(id),
    steps: await store.events(id),
  })
  const before = await all()
  expect(before.seen).toMatchObject({ looks: 3, events: 3 })
  expect(before.running.watcher).toMatchObject({ looks: 3, withProblems: 1 })
  await store.tidy()
  await store.tidy() // a second time changes nothing either
  expect(await all()).toEqual(before)

  const looks = await store.observations<ReturnType<typeof look>>('mainnet', 3)
  expect(looks.map(l => [l.body.laps.length, l.body.problems.length])).toEqual([
    [1, 0],
    [0, 0],
    [0, 1],
  ])
  const left = async (table: string) => (await store.db.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0]!.n
  expect([await left('chain_events'), await left('outbox')]).toEqual([1, 0])
  await store.close()
}, 60_000)

describe('an old lap', () => {
  const TRIP = 'evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9/exchange'
  const receipt = Object.fromEntries(readdirSync(TRIP).map(name => [name, readFileSync(join(TRIP, name), 'utf8')]))
  const WAY = ['OBSERVED', 'QUOTED', 'SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const
  type Lap = { hours: number; end?: 'COMPLETED' | 'FAILED' | 'RECOVERY_REQUIRED'; unsigned?: true; unanswered?: true; parent?: string }

  /** A lap with one payment that lands and one that Stellar turns down, as the lap wanted. Something is added after its receipt was signed. */
  async function fly(store: Store, { hours, end = 'COMPLETED', unsigned, unanswered, parent }: Lap) {
    const [id, actor] = [randomUUID(), 'public-lap']
    const run = { network: 'testnet', actor, idempotencyKey: id, route: 'R01', params: { atoms: '1' }, steps: ['out', 'back'] }
    await store.createRun(id, parent ? { ...run, parent } : run)
    for (const to of ['VALIDATING', 'PLANNED', 'READY', 'RUNNING'] as const) await store.moveRun(id, to)
    const generation = (await store.lease('account', id, 60))!
    for (const [step, outcome] of (['success', 'failed'] as const).entries()) {
      for (const to of WAY) await store.moveStep(id, step, to)
      const hash = `${id} ${step}`
      await store.recordAttempt(id, step, { network: 'testnet', hash, source: 'account', generation, validUntil: 1 })
      if (!(unanswered && step)) await store.settleAttempt(id, step, hash, outcome, 1_000 - Math.floor(hours))
    }
    await store.release(id)
    await store.moveRun(id, 'RECONCILING')
    await store.moveRun(id, end, end === 'COMPLETED' ? {} : { reason: 'our worker stopped during this lap' })
    const steps = [{ result: 'refused, as it should be', tx: { hash: `${id} 1` } }]
    const report = { ...JSON.parse(receipt['journey.json']!), steps, accounting: { networkFees: '400', principalDelta: '-100' } }
    // All of it was hours ago, and every event took a second.
    const began = Date.now() - hours * 3_600_000
    const happened = 'update events set created_at = $2::timestamptz + make_interval(secs => seq) where run_id = $1 and seq >= $3'
    await store.db.query(happened, [id, new Date(began), 0])
    await store.db.query('update runs set created_at = $2 where id = $1', [id, new Date(began)])
    const events = (await store.events(id)).map(e => canonical(e)).join('\n')
    if (!unsigned) await store.saveResult(id, report, { ...receipt, 'events.ndjson': events })
    await store.note(id, 'late', { said: 'a payment was found after all' })
    await store.db.query(happened, [id, new Date(began), events.split('\n').length])
    return id
  }
  const HOUR = 3_600_000
  /** Everything that anyone can ask about these laps. */
  const told = async (s: Store, ids: string[], now: number) => ({
    laps: await Promise.all(ids.map(id => s.run(id))),
    receipts: await Promise.all(ids.map(id => s.bundle(id))),
    parts: await s.partsOf(ids[0]!),
    list: [await s.latestRuns('public-lap', 9), await s.runsSince('public-lap', new Date(0))],
    events: await Promise.all(ids.flatMap(id => [-1, 0, 3, 21, 22, 23].map(after => s.events(id, after)))),
    history: await s.history(9),
    settled: await s.lastSettled(),
    statistics: await Promise.all([300, 40, 30, 3].map(hours => s.operations(new Date(now - hours * HOUR), 5, new Date(now)))),
  })
  const left = async (s: Store, ids: string[]) => {
    const { rows } = await s.db.query<{ id: string; packed: boolean; events: number; steps: number; payments: number }>(
      `select id, packed is not null packed, (select count(*) from events where run_id = r.id)::int events,
         (select count(*) from steps where run_id = r.id)::int steps, (select count(*) from attempts where run_id = r.id)::int payments from runs r`,
    )
    return ids.map(id => rows.find(r => r.id === id)!).map(({ packed, events, steps, payments }) => [packed, events, steps, payments])
  }

  it('is packed, and everything anyone can ask about it stays exactly the same', async () => {
    const store = await openStore()
    const whole = await fly(store, { hours: 50 })
    const ids = [
      whole,
      await fly(store, { hours: 50, parent: whole }),
      await fly(store, { hours: 35, end: 'FAILED' }),
      await fly(store, { hours: 34, unsigned: true, end: 'RECOVERY_REQUIRED' }),
      await fly(store, { hours: 33, unanswered: true }),
      await fly(store, { hours: 32 }),
      await fly(store, { hours: 2 }),
    ]
    const now = Date.now()
    const before = await told(store, ids, now)
    expect(before.events.slice(0, 6).map(events => events.length)).toEqual([24, 23, 20, 2, 1, 0])
    expect(before.statistics[0]).toMatchObject({
      laps: { started: 7, home: 5, ourFault: 2, seconds: { n: 5, worst: 23 } },
      transactions: { sent: 14, landed: 7, refused: 5, failed: 1, waiting: 1 },
      settling: { n: 13, p50: 1 },
      recovered: [{ route: 'R01' }, { route: 'R01' }],
      cost: { laps: 6, feesPerLap: '400', lostPerLap: '100' },
    })
    await store.tidy()
    await store.tidy()
    expect(await told(store, ids, now)).toEqual(before)
    const gone = [true, 1, 0, 0]
    // Still whole: no receipt to keep it in, a payment without an answer, and one of today.
    expect(await left(store, ids)).toEqual([gone, gone, gone, [false, 24, 2, 2], [false, 23, 2, 2], gone, [false, 24, 2, 2]])
    await store.close()
  }, 60_000)

  it('takes far less room, and its story can still go on', async () => {
    const store = await openStore()
    const [id, today] = [await fly(store, { hours: 30 }), await fly(store, { hours: 1 })]
    const size = async (run: string, of: string) =>
      (await store.db.query<{ n: number }>(`select ${of} n from runs where id = $1`, [run])).rows[0]!.n
    await store.tidy()
    const before = await size(today, 'pg_column_size(report) + pg_column_size(bundle)')
    expect(await size(id, 'pg_column_size(packed)')).toBeLessThan((before * 2) / 3)
    // Also when nothing had been added after the signing, so that no event of it is left to count on from.
    await store.db.query('delete from events where run_id = $1', [id])
    await store.note(id, 'later still', { said: 'and one more thing' })
    const story = await store.events(id)
    expect(story.map(e => e.seq)).toEqual([...Array(24).keys()])
    expect(story.at(-1)!.kind).toBe('later still')
    await store.close()
  }, 60_000)

  it('waits while anything about it is still open, and stays whole when an alert was about it', async () => {
    const store = await openStore()
    const ids = [
      await fly(store, { hours: 30 }),
      await fly(store, { hours: 30 }),
      await fly(store, { hours: 30 }),
      await fly(store, { hours: 30, end: 'RECOVERY_REQUIRED' }),
      await fly(store, { hours: 29 }),
    ] as const
    const [crossing, alerted, untold, , newest] = ids
    await store.db.query(
      `insert into crossings (run_id, seq, direction, source_tx, amount, recipient) values ($1, 0, 'out', 'tx', '1', 'someone')`,
      [crossing],
    )
    await store.db.query(
      `insert into alerts (id, key, network, place, severity, title, detail) values ($1, 'k', 'testnet', 'p', 'stopped', 't', $2)`,
      [randomUUID(), JSON.stringify({ run: alerted })],
    )
    // It was written down, but the program stopped before it could tell anyone.
    await store.db.query('update outbox set delivered_at = null where run_id = $1 and event_seq = 3', [untold])
    const packed = async () => {
      await store.tidy()
      expect(await store.lastSettled()).toBe(971)
      return (await left(store, [...ids])).map(([yes]) => yes)
    }
    expect(await packed()).toEqual([false, false, false, false, true])
    // The newest payment of all is still there, because it shows how far Stellar had come.
    expect(await left(store, [newest])).toEqual([[true, 1, 2, 2]])
    await store.db.query(`update crossings set state = 'arrived'`)
    await store.db.query('update outbox set delivered_at = now()')
    expect(await packed()).toEqual([true, false, true, false, true])
    await store.close()
  }, 60_000)
})

it("keeps the database's own log small, also after an hour in which very much is written", async () => {
  const home = mkdtempSync(join(tmpdir(), 'halley-'))
  const store = await openStore(join(home, 'db'))
  const log = () => {
    const folder = join(home, 'db', 'pg_wal')
    const files = readdirSync(folder).filter(name => /^[0-9A-F]{24}$/.test(name))
    return files.reduce((sum, name) => sum + statSync(join(folder, name)).size, 0) / 2 ** 20
  }
  let most = 0
  const hour = async (rounds: number) => {
    for (let n = 0; n < rounds; n++)
      await store.db.exec(
        `insert into payment_memory (key, value) select '${n}-' || i, to_jsonb(repeat(md5(random()::text), 20)) from generate_series(1, 20000) i`,
      )
    await store.db.exec('truncate payment_memory')
    most = Math.max(most, log())
    await store.tidy()
  }
  try {
    await hour(7)
    expect(most).toBeGreaterThan(100) // so there was something to let go of
    for (let quiet = 0; quiet < 3; quiet++) await hour(1)
    expect(log()).toBeLessThanOrEqual(48)
    expect((await store.disk())!.free).toBeGreaterThan(0)
  } finally {
    await store.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
}, 180_000)
