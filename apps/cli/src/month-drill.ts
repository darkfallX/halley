/**
 * Drill: a month of Halley in minutes. Does a small disk fill up? It copies real saved records, day after day, into a
 * database of its own, and cleans up and makes copies the way the server does. Every copied record gets hashes, keys, amounts
 * and times of its own, because real ones have them too. It needs no network and touches nothing of yours. Run: node apps/cli/src/month-drill.ts [--days 30] [--disk 434] [--visitors 100] [--no-clean-up]
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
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
    visitors: { type: 'string', default: '100' }, // laps that visitors add in a day, and a tenth as many Full Orbits
    'no-clean-up': { type: 'boolean', default: false },
  },
})
const [days, disk, visitors] = [Number(values.days), Number(values.disk), Number(values.visitors)]
const DAY = 86_400_000
const PARTS = 4 // a copy of the database every six hours
const [laps, orbits] = [288 + visitors, 24 + Math.round(visitors / 10)]

/** One real Full Orbit: twelve parts with a receipt each, and one receipt for the whole. The eighth part is an ordinary lap. */
const ORBIT = 'evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9'
type Files = [name: string, text: string][]
async function receiptIn(folder: string): Promise<Files> {
  const names = (await readdir(folder, { withFileTypes: true })).flatMap(e => (e.isFile() ? e.name : []))
  return Promise.all(names.map(async name => [name, await readFile(join(folder, name), 'utf8')] as [string, string]))
}
const lap = await receiptIn(join(ORBIT, 'lap'))
const parts = (await readdir(ORBIT, { withFileTypes: true })).flatMap(e => (e.isDirectory() ? join(ORBIT, e.name) : []))
const wholeOrbit = await Promise.all([ORBIT, ...parts].map(receiptIn))
const { observation } = JSON.parse(await readFile('evidence/mainnet/2026-12-23-first-look.json', 'utf8')) as { observation: object }

/** Hashes, accounts, signatures, seconds and long numbers: whatever is new in every real record. */
const OWN = /[0-9a-f]{40,}|G[A-Z2-7]{55}|[A-Za-z0-9+/]{60,}|\d{2}\.\d{3}(?=Z)|\d{5,}/g
function another(old: string): string {
  if (/^[\d.]+$/.test(old)) return old.replace(/\d/g, (_digit, at) => String(at ? randomInt(10) : randomInt(1, 10)))
  if (/^[0-9a-f]+$/.test(old)) return randomBytes(old.length).toString('hex').slice(0, old.length)
  const text = randomBytes(old.length).toString('base64').slice(0, old.length)
  return old.startsWith('G')
    ? `G${text
        .slice(1)
        .toUpperCase()
        .replace(/[^A-Z2-7]/g, 'A')}`
    : text
}
/** The same record with values of its own. What was the same in two places still is. */
function copyOf(files: Files): Record<string, string> {
  const seen = new Map<string, string>()
  const own = (old: string) => seen.get(old) ?? seen.set(old, another(old)).get(old)!
  return Object.fromEntries(files.map(([name, text]) => [name, text.replace(OWN, own)]))
}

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

/** Copies one saved run so many times over six hours, each with every row that a real one leaves. */
async function fly(saved: Files, count: number, from: Date) {
  for (let n = 0; n < count; n++) {
    const [id, at] = [randomUUID(), new Date(from.getTime() + (n * DAY) / PARTS / count)]
    const files = copyOf(saved)
    const kind = ['report.json', 'journey.json', 'experiment.json', 'orbit.json'].find(name => files[name])!
    const [report, bundle, events] = [files[kind]!, JSON.stringify(files), files['events.ndjson']]
    if (!events) {
      // A trial on pools of its own. It keeps its whole story in its receipt from the start.
      await db.query(
        `insert into experiments (id, actor, idempotency_key, scenario, state, created_at, report, bundle) values ($1::uuid, 'orbit', $1::text, 'plan', 'as expected', $2, $3, $4)`,
        [id, at, report, bundle],
      )
      continue
    }
    await db.transaction(async tx => {
      const route: string = kind === 'orbit.json' ? 'R10' : (JSON.parse(report).route ?? 'R01')
      await tx.query(
        `insert into runs (id, network, actor, idempotency_key, request_digest, route, state, created_at) values ($1, 'testnet', 'public-lap', $1, repeat('0', 64), $2, 'COMPLETED', $3)`,
        [id, route, at],
      )
      const told = `[${events.trim().split('\n').join()}]`
      await tx.query(
        `insert into events (run_id, seq, kind, body, created_at) select $1, seq, kind, body, $2 from jsonb_to_recordset($3) as e(seq int, kind text, body jsonb)`,
        [id, at, told],
      )
      await tx.query('insert into outbox (run_id, event_seq, delivered_at) select $1, seq, $2 from events where run_id = $1', [id, at])
      await tx.query(
        `insert into steps (run_id, seq, name, state) select $1, s, 'step ' || s, 'RECONCILED'
         from generate_series(0, (select max((body->>'step')::int) from events where run_id = $1)) s`,
        [id],
      )
      await tx.query(
        `insert into attempts (network, tx_hash, run_id, seq, source_account, generation, valid_until, outcome, ledger)
         select 'testnet', body->>'hash', $1, (body->>'step')::int, repeat('G', 56), 1, 1, 'success', extract(epoch from $2::timestamptz)::int / 5
         from events where run_id = $1 and body->>'to' = 'SUBMITTED' and body ? 'hash'
         on conflict do nothing`,
        [id, at],
      )
      await tx.query('update runs set report = $2, bundle = $3 where id = $1', [id, report, bundle])
    })
  }
}

/** Six hours of laps and Full Orbits, and six hours of looks at the real network. */
async function sixHours(from: Date, tag: string) {
  await fly(lap, Math.round(laps / PARTS), from)
  for (const part of wholeOrbit) await fly(part, Math.round(orbits / PARTS), from)
  const looks = Array.from({ length: 360 }, () => copyOf([['look', JSON.stringify(observation)]]).look!)
  await db.query(
    `insert into observations (network, observed_at, digest, body)
     select 'mainnet', $1::timestamptz + make_interval(mins => n::int), md5(n::text || $1) || md5($1 || n::text), look
     from jsonb_array_elements($2::jsonb) with ordinality as l(look, n)`,
    [from, `[${looks.join()}]`],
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
    : `It never held more than ${most.toFixed(0)} of ${disk} MB, with ${laps} laps and ${orbits} Full Orbits a day.${slowest ? ` The slowest clean-up took ${(slowest / 1_000).toFixed(1)} s.` : ''}`,
)
if (full) process.exitCode = 1
