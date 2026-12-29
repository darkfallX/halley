import type { PGlite } from '@electric-sql/pglite'

export type PriceNote = { at: Date; note: string; stellar: string | null; tx: string | null; ledger: number | null; closed_at: Date | null }
export type MarkRow<Swap = unknown> = {
  tx: string
  at: Date
  /** What our price said the swap would lose, in hundredths of a percent. Null when we had no price in time. */
  said_bps: number | null
  loss_bps: number
  lost: string
  was_lost: boolean
  price_tx: string | null
  /** Whether that price also had what Stellar's own exchange paid. */
  with_stellar: boolean
  swap: Swap
}
export type MarkCount = {
  judged: number
  rightlyRefused: number
  wronglyRefused: number
  rightlyPassed: number
  missed: number
  kept: string
}

/** Our prices as we wrote them down beforehand, and how every real swap marked them afterwards. */
export class MarksStore {
  readonly #db: PGlite
  constructor(db: PGlite) {
    this.#db = db
  }

  async note(at: string, note: string, stellar: string) {
    await this.#db.query('insert into price_notes (at, note, stellar) values ($1, $2, $3) on conflict (at) do nothing', [at, note, stellar])
  }
  async written(at: string, tx: string, ledger: number, closedAt: Date) {
    await this.#db.query('update price_notes set tx = $2, ledger = $3, closed_at = $4 where at = $1', [at, tx, ledger, closedAt])
  }
  /** The newest price that was on Stellar before that moment. */
  async before(moment: string) {
    return (
      (
        await this.#db.query<PriceNote>(
          'select at, note, stellar, tx, ledger, closed_at from price_notes where closed_at < $1 order by closed_at desc limit 1',
          [moment],
        )
      ).rows[0] ?? null
    )
  }
  async notes() {
    const { rows } = await this.#db.query<{ n: number; first: Date | null }>(
      'select count(*)::int n, min(closed_at) first from price_notes where closed_at is not null',
    )
    const newest = await this.#db.query<PriceNote>(
      'select at, note, stellar, tx, ledger, closed_at from price_notes where closed_at is not null order by closed_at desc limit 1',
    )
    return { ...rows[0]!, newest: newest.rows[0] ?? null }
  }

  async known(txs: string[]) {
    return new Set((await this.#db.query<{ tx: string }>('select tx from marks where tx = any($1)', [txs])).rows.map(r => r.tx))
  }
  /** Once and for good: a mark that is there is never written again. */
  async mark(m: Omit<MarkRow, 'at'> & { at: string }) {
    await this.#db.query(
      `insert into marks (tx, at, said_bps, loss_bps, lost, was_lost, price_tx, with_stellar, swap)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (tx) do nothing`,
      [m.tx, m.at, m.said_bps, m.loss_bps, m.lost, m.was_lost, m.price_tx, m.with_stellar, JSON.stringify(m.swap)],
    )
  }
  /**
   * With one limit: right or wrong, for every swap that had a price of that kind, with Stellar's own beside it or without.
   * `kept` is what the refused losses came to.
   */
  async count(limitBps: number, withStellar: boolean): Promise<MarkCount> {
    return (
      await this.#db.query<MarkCount>(
        `select count(*)::int judged,
           count(*) filter (where said_bps > $1 and was_lost)::int "rightlyRefused",
           count(*) filter (where said_bps > $1 and not was_lost)::int "wronglyRefused",
           count(*) filter (where said_bps <= $1 and not was_lost)::int "rightlyPassed",
           count(*) filter (where said_bps <= $1 and was_lost)::int missed,
           coalesce(sum(lost) filter (where said_bps > $1 and was_lost), 0)::text kept
         from marks where said_bps is not null and with_stellar = $2`,
        [limitBps, withStellar],
      )
    ).rows[0]!
  }
  async unknown() {
    return (await this.#db.query<{ n: number }>('select count(*)::int n from marks where said_bps is null')).rows[0]!.n
  }
  /** The swaps that say most about us: every loss, and everything that we would have refused. Newest first. */
  async telling<Swap>(limitBps: number, most: number) {
    return (
      await this.#db.query<MarkRow<Swap>>(
        'select tx, at, said_bps, loss_bps, lost::text, was_lost, price_tx, with_stellar, swap from marks where was_lost or said_bps > $1 order by at desc limit $2',
        [limitBps, most],
      )
    ).rows
  }
  async latest<Swap>(most: number) {
    return (
      await this.#db.query<MarkRow<Swap>>(
        'select tx, at, said_bps, loss_bps, lost::text, was_lost, price_tx, with_stellar, swap from marks order by at desc limit $1',
        [most],
      )
    ).rows
  }
}
