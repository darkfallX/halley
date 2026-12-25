import type { PGlite } from '@electric-sql/pglite'
import { RUN_NEXT } from '@orbit/domain'
import { FACTS } from './facts.ts'
import { type Kept, type Step, pack } from './packed.ts'

/** The database's own log may grow to this. By default it grows until the disk is full, because nothing here trims it. */
export const SMALL_LOG = ['-c', 'max_wal_size=32MB', '-c', 'min_wal_size=32MB']
/** For so long, a look at the real network is kept with every price in it. */
const WHOLE_DAYS = 3
/** After that, nobody is watching a run any more, and what it leaves behind is packed. */
const RUN_DAYS = 1
const ENDED = Object.entries(RUN_NEXT).flatMap(([state, next]) => (next.length ? [] : state))

/**
 * The dollar never stops, so whatever is kept for ever must be small. Meant for every hour. It lets go of what nobody can
 * ask for any more, and packs what is old. Every lap, receipt and failure stays, and so does every count.
 */
export async function tidy(db: PGlite, now = new Date()) {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const old = daysAgo(WHOLE_DAYS)
  await db.transaction(async tx => {
    await tx.query('delete from outbox where delivered_at is not null')
    // Its time and its problems stay, because they are counted. Its digest stays too, and is still that of the whole look.
    await tx.query(
      `update observations set body = body || '{"prices": {}, "issuers": {}, "laps": [], "inputs": []}'
       where observed_at < $1 and (body->'laps' <> '[]' or body->'inputs' <> '[]')`,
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
  while (await packOldest(db, daysAgo(RUN_DAYS))) await new Promise(setImmediate)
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
async function packOldest(db: PGlite, before: Date): Promise<boolean> {
  return db.transaction(async tx => {
    const run = (
      await tx.query<Omit<Kept, 'steps'> & { id: string }>(
        `select id, report, bundle from runs r where bundle is not null and created_at < $1 and state = any($2)
           and not exists (select from attempts where run_id = r.id and outcome = 'pending')
           and not exists (select from crossings where run_id = r.id and state <> 'arrived')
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
    await tx.query(`update runs r set facts = ${FACTS}, let_go = $3, packed = $2, report = null, bundle = null where id = $1`, [
      id,
      pack({ report, bundle, steps }),
      signed,
    ])
    await tx.query('delete from events where run_id = $1 and seq < $2', [id, signed])
    // The newest settled payment of all stays: that is how we notice that Stellar has wiped its test network.
    await tx.query('delete from attempts where run_id = $1 and ledger is distinct from (select max(ledger) from attempts)', [id])
    await tx.query('delete from steps s where run_id = $1 and not exists (select from attempts where run_id = $1 and seq = s.seq)', [id])
    return true
  })
}
