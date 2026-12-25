/**
 * Drill: a month of Halley in minutes. Does a small disk fill up? It copies real saved records, day after day, into a
 * database of its own, and cleans up and makes copies the way the server does. It needs no network and touches nothing of
 * yours. Run: node apps/cli/src/month-drill.ts [--days 30] [--disk 434] [--visitors 100] [--no-clean-up]
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { openStore } from '@orbit/db'

const { values } = parseArgs({
  options: {
    days: { type: 'string', default: '30' },
    disk: { type: 'string', default: '434' }, // in MB. What half a gigabyte really holds
    visitors: { type: 'string', default: '100' }, // laps that visitors add in a day
    'no-clean-up': { type: 'boolean', default: false },
  },
})
const [days, disk, visitors] = [Number(values.days), Number(values.disk), Number(values.visitors)]
const DAY = 86_400_000
const PARTS = 4 // a copy of the database every six hours
const laps = Math.round((288 + visitors) / PARTS)

const LAP = 'evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9/lap'
const receipt = Object.fromEntries(
  await Promise.all((await readdir(LAP)).map(async f => [f, await readFile(join(LAP, f), 'utf8')] as const)),
)
const events = receipt['events.ndjson']!.split('\n').map(line => JSON.parse(line) as { seq: number; kind: string; body: object })
const { observation } = JSON.parse(await readFile('evidence/mainnet/2026-12-23-first-look.json', 'utf8')) as { observation: object }

const home = await mkdtemp(join(tmpdir(), 'halley-month-'))
const [folder, copies] = [join(home, 'db'), join(home, 'copies')]
const store = await openStore(folder)
const { db } = store
const MB = 2 ** 20
async function size(path: string): Promise<number> {
  if (!existsSync(path)) return 0
  const inside = await readdir(path, { recursive: true, withFileTypes: true })
  const sizes = inside.filter(e => e.isFile()).map(e => stat(join(e.parentPath, e.name)).then(s => s.size))
  return (await Promise.all(sizes)).reduce((a, b) => a + b, 0) / MB
}

/** Six hours of laps, each with the changes that a real one makes, and six hours of looks at the real network. */
async function sixHours(from: Date, tag: string) {
  await db.exec(`create temp table now_flying as select n, gen_random_uuid()::text id,
    '${from.toISOString()}'::timestamptz + make_interval(secs => n * ${21_600 / laps}) as t from generate_series(1, ${laps}) n`)
  await db.query(
    `insert into runs (id, network, actor, idempotency_key, request_digest, route, state, created_at)
     select id, 'testnet', 'public-lap', $1::text || n, repeat('0', 64), 'R01', 'COMPLETED', t from now_flying`,
    [tag],
  )
  await db.exec(
    `insert into steps (run_id, seq, name, state) select id, s, 'step ' || s, 'RECONCILED' from now_flying, generate_series(0, 2) s`,
  )
  for (const e of events) {
    await db.query('insert into events (run_id, seq, kind, body, created_at) select id, $1, $2, $3, t from now_flying', [
      e.seq,
      e.kind,
      JSON.stringify(e.body),
    ])
    await db.query('insert into outbox (run_id, event_seq, delivered_at) select id, $1, t from now_flying', [e.seq])
    await db.exec('update runs set cancelled = cancelled where id in (select id from now_flying)')
  }
  await db.exec(`insert into attempts (network, tx_hash, run_id, seq, source_account, generation, valid_until, outcome, ledger)
    select 'testnet', md5(id || s) || md5(id), id, s, repeat('G', 56), 1, 1, 'success', 1 from now_flying, generate_series(0, 2) s`)
  await db.query('update runs set report = $1, bundle = $2 where id in (select id from now_flying)', [
    receipt['report.json'],
    JSON.stringify(receipt),
  ])
  await db.exec('drop table now_flying')
  await db.query(
    `insert into observations (network, observed_at, digest, body)
     select 'mainnet', $1::timestamptz + make_interval(mins => n), repeat('0', 64), $2 from generate_series(1, 360) n`,
    [from, JSON.stringify(observation)],
  )
  await db.query(
    `insert into chain_events select 'mainnet', $1::text || n, n, $2::timestamptz + make_interval(secs => n * 15), repeat('C', 56), md5($1 || n) || md5(n::text),
       '["AAAADwAAAAhSRURTVE9ORQ=="]', (select string_agg(md5($1 || n || i), '') from generate_series(1, 16) i) from generate_series(1, 1440) n`,
    [tag, from],
  )
}

const began = Date.now()
let [most, slowest, full] = [0, 0, 0]
try {
  for (let day = 1; day <= days && !full; day++) {
    for (let part = 0; part < PARTS; part++) {
      const from = new Date(began + (day - 1 + part / PARTS) * DAY)
      await sixHours(from, `${day}-${part}-`)
      if (!values['no-clean-up']) {
        const since = performance.now()
        await store.tidy(from)
        slowest = Math.max(slowest, performance.now() - since)
      }
      const used = (await size(folder)) + (await size(copies))
      await store.backUp(copies, 8, async () =>
        values['no-clean-up'] ? { free: Infinity, size: Infinity } : { free: (disk - used) * MB, size: disk * MB },
      )
      most = Math.max(most, (await size(folder)) + (await size(copies)))
    }
    const [db, saved] = [await size(folder), await size(copies)]
    if (most > disk) full = day
    if (day === 1 || day % 5 === 0 || full || day === days)
      console.log(
        `Day ${String(day).padStart(2)}  database ${db.toFixed(0).padStart(3)} MB, copies ${saved.toFixed(0).padStart(3)} MB in ${(await readdir(copies)).length}, left ${Math.max(0, disk - db - saved).toFixed(0)} of ${disk} MB`,
      )
  }
} finally {
  await store.close()
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
console.log(
  full
    ? `The disk was full on day ${full}.`
    : `It never held more than ${most.toFixed(0)} of ${disk} MB, with ${288 + visitors} laps a day.${slowest ? ` The slowest clean-up took ${(slowest / 1_000).toFixed(1)} s.` : ''}`,
)
if (full) process.exitCode = 1
