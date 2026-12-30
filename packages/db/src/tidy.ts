import type { PGlite, Transaction } from '@electric-sql/pglite'
import { RUN_NEXT, canonical } from '@orbit/domain'
import { AWAY } from './away.ts'
import { FACTS } from './facts.ts'
import { type Kept, type Step, pack, unpack } from './packed.ts'

/** The database's own log may grow to this. By default it grows until the disk is full, because nothing here trims it. */
export const SMALL_LOG = ['-c', 'max_wal_size=32MB', '-c', 'min_wal_size=32MB']
/** What it keeps at hand. By default it takes 128 MB of memory, for tables that are a few MB each. */
export const SMALL_SHELF = ['-c', 'shared_buffers=16MB']
/** For so long, everything is kept just as it was written down. After that, nobody is watching a run any more. */
const WHOLE_MS = 86_400_000
const ENDED = Object.entries(RUN_NEXT).flatMap(([state, next]) => (next.length ? [] : state))

/**
 * The dollar never stops, so whatever is kept for ever must be small. Meant for every hour. It lets go of what nobody can
 * ask for any more, and packs what is old. Every lap, receipt and failure stays, and so does every count.
 */
export async function tidy(db: PGlite, now = new Date()) {
  const old = new Date(now.getTime() - WHOLE_MS)
  await db.transaction(async tx => {
    await tx.query('delete from outbox where delivered_at is not null')
    // Its time and its problems stay, because they are counted. Its digest stays too, and is still that of the whole look.
    // The looks that began an incident, or last showed it, are its proof. They stay whole.
    await tx.query(
      `update observations set body = body || '{"prices": {}, "issuers": {}, "laps": [], "inputs": []}'
       where observed_at < $1 and (body->'laps' <> '[]' or body->'inputs' <> '[]') and digest not in (
         select d from alerts, unnest(array[detail->>'observation', detail->'first'->>'observation']) d where d is not null)`,
      [old],
    )
    await tx.query(
      `with gone as (delete from chain_events where at < $1 returning network),
         counted as (select network, count(*) n from gone group by network)
       update event_progress p set let_go = let_go + counted.n from counted where counted.network = p.network`,
      [old],
    )
  })
  // One at a time, so that whoever is asking for something never waits for all of them.
  while ((await packRun(db, old)) || (await packTrial(db, old))) await new Promise(setImmediate)
  // A database server does these two by itself. Inside our program, nobody else will. The first makes the freed room usable
  // again, and the second lets go of the log.
  await db.exec('vacuum')
  await db.exec('checkpoint')
}

/**
 * Packs what the oldest finished run left behind, once and for good. Its signed receipt holds every event up to the signing,
 * word for word, so those are let go, together with its steps and its settled payments. What the statistics need from them is
 * worked out first. An answer that came after the signing is only in the table, and stays there.
 * A run waits while a payment or a dollar of its own is still on the way, and for good when an alert was about it.
 */
async function packRun(db: PGlite, before: Date): Promise<boolean> {
  return db.transaction(async tx => {
    const run = (
      await tx.query<Omit<Kept, 'steps'> & { id: string }>(
        `select id, report, bundle from runs r where bundle is not null and created_at < $1 and state = any($2)
           and not exists (select from attempts where run_id = r.id and outcome = 'pending')
           and not exists (select from crossings where run_id = r.id and state <> 'arrived')
           and not ${AWAY}
           and not exists (select from outbox where run_id = r.id)
           and not exists (select from alerts where detail->>'run' = r.id)
         order by created_at limit 1 for update`,
        [before, ENDED],
      )
    ).rows[0]
    if (!run) return false
    const { id, report, bundle } = run
    const { rows: steps } = await tx.query<Step>('select name, state from steps where run_id = $1 order by seq', [id])
    const signed = bundle['events.ndjson']?.split('\n').filter(Boolean).length ?? 0
    await tx.query(`update runs r set facts = ${FACTS}, let_go = $2 where id = $1`, [id, signed])
    await putAway(tx, 'runs', 'route', id, { report, bundle, steps })
    await tx.query('delete from events where run_id = $1 and seq < $2', [id, signed])
    // The newest settled payment of all stays: that is how we notice that Stellar has wiped its test network.
    await tx.query('delete from attempts where run_id = $1 and ledger is distinct from (select max(ledger) from attempts)', [id])
    await tx.query('delete from steps s where run_id = $1 and not exists (select from attempts where run_id = $1 and seq = s.seq)', [id])
    return true
  })
}

/** A trial kept its whole story in its receipt from the start, so there is nothing else to let go of. */
async function packTrial(db: PGlite, before: Date): Promise<boolean> {
  return db.transaction(async tx => {
    const trial = (
      await tx.query<Omit<Kept, 'steps'> & { id: string }>(
        'select id, report, bundle from experiments where bundle is not null and created_at < $1 order by created_at limit 1 for update',
        [before],
      )
    ).rows[0]
    if (!trial) return false
    await putAway(tx, 'experiments', 'scenario', trial.id, { report: trial.report, bundle: trial.bundle, steps: [] })
    return true
  })
}

/** Packs one like the first of its kind. It is opened again and compared before anything is let go. */
async function putAway(tx: Transaction, table: 'runs' | 'experiments', kind: 'route' | 'scenario', id: string, kept: Kept) {
  const first = (
    await tx.query<{ id: string; packed: Uint8Array }>(
      `select id, packed from ${table} where packed is not null and packed_like is null and ${kind} = (select ${kind} from ${table} where id = $1)`,
      [id],
    )
  ).rows[0]
  const pattern = first?.packed ?? null
  const packed = pack(kept, pattern)
  if (canonical(unpack(packed, pattern)) !== canonical(kept)) throw new Error(`${id} did not come back as it was, so it stays as it is`)
  await tx.query(`update ${table} set packed = $2, packed_like = $3, report = null, bundle = null where id = $1`, [
    id,
    packed,
    first?.id ?? null,
  ])
}
