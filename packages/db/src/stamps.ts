import type { PGlite } from '@electric-sql/pglite'
import { sha256 } from '@orbit/domain'

export type StampRow = { run_id: string; receipt: string; tx: string | null; valid_until: number | null; ledger: number | null }

/** Which receipts the notary on Stellar has stamped. Only what cannot be worked out again is kept. */
export class StampsStore {
  readonly #db: PGlite
  constructor(db: PGlite) {
    this.#db = db
  }

  /**
   * The newest receipt that waits for its stamp, because somebody may be looking at it: of a trip somebody asked for, or of a whole orbit. Our own five-minute laps are on
   * Stellar already, reported by three signers, so they do not wait here. `except` is whose they are.
   */
  async next(except: string): Promise<StampRow | null> {
    const run = (
      await this.#db.query<{ id: string; manifest: string }>(
        `select r.id, r.bundle->>'manifest.json' manifest from runs r left join stamps s on s.run_id = r.id
         where r.bundle is not null and r.parent_id is null and r.actor <> $1 and s.ledger is null and r.created_at > now() - interval '1 day'
         order by r.created_at desc limit 1`,
        [except],
      )
    ).rows[0]
    if (!run) return null
    await this.#db.query('insert into stamps (run_id, receipt) values ($1, $2) on conflict (run_id) do nothing', [
      run.id,
      sha256(run.manifest),
    ])
    return this.of(run.id)
  }
  async of(run: string) {
    return (
      (await this.#db.query<StampRow>('select run_id, receipt, tx, valid_until, ledger from stamps where run_id = $1', [run])).rows[0] ??
      null
    )
  }
  /** Before it is sent, so that a transaction of ours is never unknown to us. */
  async sending(run: string, tx: string, validUntil: number) {
    await this.#db.query('update stamps set tx = $2, valid_until = $3 where run_id = $1', [run, tx, validUntil])
  }
  /** `tx` is null when somebody else brought this receipt to the notary first. */
  async done(run: string, tx: string | null, ledger: number) {
    await this.#db.query('update stamps set tx = $2, ledger = $3 where run_id = $1', [run, tx, ledger])
  }
}
