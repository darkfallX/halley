import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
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

it('packs an old lap into half the room, and gives it back exactly as it was, with what came after the signing', async () => {
  const store = await openStore()
  const LAP = 'evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9/exchange'
  const receipt = Object.fromEntries(readdirSync(LAP).map(name => [name, readFileSync(join(LAP, name), 'utf8')]))
  const fly = async (days: number, o: { sign: boolean; parent?: string }) => {
    const [id, actor] = [randomUUID(), 'me']
    const run = { network: 'testnet', actor, idempotencyKey: id, route: 'R01', params: { atoms: '1' }, steps: ['out'] }
    await store.createRun(id, o.parent ? { ...run, parent: o.parent } : run)
    for (const to of ['VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING', 'COMPLETED'] as const) await store.moveRun(id, to)
    const events = (await store.events(id)).map(e => canonical(e)).join('\n')
    if (o.sign) await store.saveResult(id, JSON.parse(receipt['journey.json']!), { ...receipt, 'events.ndjson': events })
    await store.note(id, 'late', { said: 'a payment was found after all' })
    await store.db.query(`update runs set created_at = now() - make_interval(days => $2) where id = $1`, [id, days])
    return id
  }
  const old = await fly(9, { sign: true })
  const [part, unsigned, recent] = [await fly(9, { sign: true, parent: old }), await fly(9, { sign: false }), await fly(7, { sign: true })]
  const ids = [old, part, unsigned, recent]
  /** Everything anyone can ask about these laps. */
  const told = async (s: Store) => ({
    laps: await Promise.all(ids.map(id => s.run(id))),
    receipts: await Promise.all(ids.map(id => s.bundle(id))),
    parts: await s.partsOf(old),
    list: [await s.latestRuns('me', 9), await s.runsSince('me', new Date(0))],
    events: await Promise.all(ids.flatMap(id => [-1, 0, 3, 5, 6, 7].map(after => s.events(id, after)))),
  })
  const before = await told(store)
  expect(before.events.slice(0, 6).map(events => events.length)).toEqual([8, 7, 4, 2, 1, 0])
  expect([before.receipts[0]!['journey.json'], before.parts.length, before.list[0]!.length]).toEqual([receipt['journey.json'], 1, 4])
  await store.tidy()
  await store.tidy()
  expect(await told(store)).toEqual(before)

  type Row = { id: string; events: number; kept: number; packed: number | null }
  const { rows } = await store.db.query<Row>(
    `select id, (select count(*) from events where run_id = id)::int events, pg_column_size(report) + pg_column_size(bundle) kept, pg_column_size(packed) packed from runs`,
  )
  const row = (id: string) => rows.find(r => r.id === id)!
  expect(ids.map(id => row(id).events)).toEqual([1, 1, 8, 8])
  expect(ids.map(id => row(id).packed === null)).toEqual([false, false, true, true])
  expect(row(old).packed!).toBeLessThan(row(recent).kept / 2)
  await store.close()
}, 60_000)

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
