import type { PGlite } from '@electric-sql/pglite'
import { type Kept, pack } from './packed.ts'

/** The database's own log may grow to this. By default it grows until the disk is full, because nothing here trims it. */
export const SMALL_LOG = ['-c', 'max_wal_size=32MB', '-c', 'min_wal_size=32MB']
/** For so long, a look at the real network is kept with every price in it. */
const WHOLE_DAYS = 3
/** Statistics look back 7 days, and need every run in them as it was, with all its events. */
const RUN_DAYS = 8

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
 * Packs the report and the receipt of the oldest run that still has them side by side, once and for good. A signed receipt
 * holds every event up to its signing, word for word, so the second copy of those is let go. `Store.events` reads them from
 * the receipt. An answer that came after the signing is only in the table, and stays there.
 */
async function packOldest(db: PGlite, before: Date): Promise<boolean> {
  return db.transaction(async tx => {
    const run = (
      await tx.query<Kept & { id: string }>(
        'select id, report, bundle from runs where bundle is not null and created_at < $1 order by created_at limit 1 for update',
        [before],
      )
    ).rows[0]
    if (!run) return false
    const { id, report, bundle } = run
    await tx.query('update runs set packed = $2, report = null, bundle = null where id = $1', [id, pack({ report, bundle })])
    const signed = bundle['events.ndjson']?.split('\n').filter(Boolean).length ?? 0
    await tx.query(
      'delete from events e where run_id = $1 and seq < $2 and not exists (select from outbox o where o.run_id = e.run_id and o.event_seq = e.seq)',
      [id, signed],
    )
    return true
  })
}
