import type { PGlite } from '@electric-sql/pglite'

/** `kit` holds what only our server needs to run the round. It is let go once the round is over. */
export type RoundRow<Copy = unknown, Kit = unknown, Round = unknown> = {
  id: string
  ours: boolean
  copy: Copy
  kit: Kit | null
  round: Round | null
}
export type RoundEnd = { mark: string; seconds: number | null }
/** A copy is only good while its prices and reports are, which is a day. */
const FRESH = `made_at > now() - interval '12 hours'`

/** Private copies of the route that are ready to be broken, and what became of each. */
export class RoundsStore {
  readonly #db: PGlite
  constructor(db: PGlite) {
    this.#db = db
  }

  async add(id: string, copy: object, kit: object) {
    await this.#db.query('insert into rounds (id, copy, kit) values ($1, $2, $3)', [id, JSON.stringify(copy), JSON.stringify(kit)])
  }
  async ready() {
    return (await this.#db.query<{ n: number }>(`select count(*)::int n from rounds where taken_at is null and ${FRESH}`)).rows[0]!.n
  }
  /** Gives the oldest copy away. Nobody ever gets one that somebody else had. */
  async take<Copy, Kit>(ours: boolean) {
    return (
      (
        await this.#db.query<RoundRow<Copy, Kit>>(
          `update rounds set taken_at = now(), ours = $1
           where id = (select id from rounds where taken_at is null and ${FRESH} order by made_at limit 1) and taken_at is null
           returning id, ours, copy, kit, round`,
          [ours],
        )
      ).rows[0] ?? null
    )
  }
  async save(id: string, round: object) {
    await this.#db.query('update rounds set round = $2 where id = $1', [id, JSON.stringify(round)])
  }
  async close(id: string, round: object, end: RoundEnd) {
    await this.#db.query('update rounds set round = $2, mark = $3, seconds = $4, kit = null where id = $1', [
      id,
      JSON.stringify(round),
      end.mark,
      end.seconds,
    ])
  }
  async get<Round>(id: string) {
    return (await this.#db.query<{ round: Round | null }>('select round from rounds where id = $1', [id])).rows[0]?.round ?? null
  }
  /** What a stopped server left open. */
  async open<Copy, Kit, Round>() {
    return (
      await this.#db.query<RoundRow<Copy, Kit, Round>>(
        'select id, ours, copy, kit, round from rounds where taken_at is not null and mark is null order by taken_at',
      )
    ).rows
  }
  /** Copies that nobody took in time. They were never a round, so nothing is lost. */
  async throwAway() {
    return (await this.#db.query(`delete from rounds where taken_at is null and not (${FRESH}) returning 1`)).rows.length
  }
  async takenToday() {
    return (await this.#db.query<{ n: number }>(`select count(*)::int n from rounds where taken_at > now() - interval '1 day'`)).rows[0]!.n
  }

  /** How many ended how, and how long the right answers took. Our own tests apart from everybody else's. */
  async score(ours: boolean, right: string[]) {
    const [marks, times] = await Promise.all([
      this.#db.query<{ mark: string; n: number }>(
        'select mark, count(*)::int n from rounds where mark is not null and ours = $1 group by mark',
        [ours],
      ),
      this.#db.query<{ middle: number | null; worst: number | null }>(
        `select percentile_cont(0.5) within group (order by seconds) as middle, max(seconds) as worst
         from rounds where mark = any($2) and ours = $1 and seconds is not null`,
        [ours, right],
      ),
    ])
    const { middle, worst } = times.rows[0]!
    return {
      marks: Object.fromEntries(marks.rows.map(r => [r.mark, r.n])),
      seconds: middle === null || worst === null ? null : { middle, worst },
    }
  }
  /** Newest first. A round that nobody played says nothing about us, so it is left out. */
  async latest<Round>(limit: number) {
    return (
      await this.#db.query<{ round: Round; seconds: number | null }>(
        `select round, seconds from rounds where mark is not null and mark <> 'not played' order by taken_at desc limit $1`,
        [limit],
      )
    ).rows
  }
}
