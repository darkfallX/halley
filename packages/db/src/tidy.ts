import type { PGlite } from '@electric-sql/pglite'

/** The database's own log may grow to this. By default it grows until the disk is full, because nothing here trims it. */
export const SMALL_LOG = ['-c', 'max_wal_size=32MB', '-c', 'min_wal_size=32MB']
/** For so long, a look at the real network is kept with every price in it. */
const WHOLE_DAYS = 3
/** Statistics look back 7 days, and need every event of every run in them. */
const EVENT_DAYS = 8

/**
 * The dollar never stops, so whatever is kept for ever must be small. Meant for every hour. It lets go of what nobody can
 * ask for any more. Every lap, receipt and failure stays, and so does every count.
 */
export async function tidy(db: PGlite, now = new Date()) {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const old = daysAgo(WHOLE_DAYS)
  await db.transaction(async tx => {
    await tx.query('delete from outbox where delivered_at is not null')
    // A signed receipt holds every event up to its signing, word for word, so a second copy is let go. `Store.events` reads
    // it from there. An answer that came after the signing is only here, and stays.
    await tx.query(
      `delete from events e using (select id, array_length(string_to_array(bundle->>'events.ndjson', E'\\n'), 1) signed from runs
         where created_at < $1 and bundle ? 'events.ndjson') old
       where e.run_id = old.id and e.seq < old.signed and not exists (select from outbox o where o.run_id = e.run_id and o.event_seq = e.seq)`,
      [daysAgo(EVENT_DAYS)],
    )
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
  // A database server does these two by itself. Inside our program, nobody else will. The first makes the freed room usable
  // again, and the second lets go of the log.
  await db.exec('vacuum')
  await db.exec('checkpoint')
}
