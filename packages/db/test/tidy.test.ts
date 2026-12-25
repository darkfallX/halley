import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openStore } from '../src/index.ts'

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
