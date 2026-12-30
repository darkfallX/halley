import { randomUUID } from 'node:crypto'
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { sha256 } from '@orbit/domain'

type Signal = {
  key: string
  network: string
  place: string
  size: string | null
  severity: string
  good: boolean | null
  title: string
  detail: Record<string, unknown>
  closing?: Record<string, unknown>
}
export type AlertRow = {
  id: string
  key: string
  network: string
  place: string
  size: string | null
  severity: string
  title: string
  detail: Record<string, unknown>
  opened_at: Date
  last_seen: Date
  closed_at: Date | null
}
export type Delivery = { id: string; url: string; body: object; attempts: number }
export type DeliveryRow = {
  id: string
  kind: string
  state: 'waiting' | 'sent' | 'given up'
  attempts: number
  last_error: string | null
  created_at: Date
  body: object
}
const COLUMNS = 'id, key, network, place, size, severity, title, detail, opened_at, last_seen, closed_at'
const REMIND_AFTER_MINUTES = 60

/** One alert per problem, however often we see it. Everyone who asked is told when it starts, each hour, and when it ends. */
export class Alerts {
  readonly #db: PGlite
  constructor(db: PGlite) {
    this.#db = db
  }

  /** Returns what changed. A problem that we can no longer see stays open, marked as one we cannot tell about. */
  async apply(signals: Signal[]): Promise<{ opened: string[]; closed: string[] }> {
    const [opened, closed]: [string[], string[]] = [[], []]
    const known = new Set((await this.#db.query<{ key: string }>('select key from alerts where closed_at is null')).rows.map(a => a.key))
    for (const s of signals) {
      // Nearly always nothing is wrong, and then there is nothing to write down.
      if (s.good !== false && !known.has(s.key)) continue
      if (s.good === null) {
        await this.#db.query(`update alerts set detail = detail || '{"now": "unknown"}' where key = $1 and closed_at is null`, [s.key])
        continue
      }
      await this.#db.transaction(async tx => {
        const open = (await tx.query<AlertRow>(`select ${COLUMNS} from alerts where key = $1 and closed_at is null for update`, [s.key]))
          .rows[0]
        if (s.good) {
          if (!open) return
          const done = (
            await tx.query<AlertRow>(`update alerts set closed_at = now(), detail = detail || $2 where id = $1 returning ${COLUMNS}`, [
              open.id,
              JSON.stringify(s.closing ?? {}),
            ])
          ).rows[0]!
          await this.#tell(tx, done, 'over', 0)
          closed.push(s.key)
        } else if (!open) {
          const made = (
            await tx.query<AlertRow>(
              `insert into alerts (id, key, network, place, size, severity, title, detail) values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${COLUMNS}`,
              [randomUUID(), s.key, s.network, s.place, s.size, s.severity, s.title, JSON.stringify(s.detail)],
            )
          ).rows[0]!
          await this.#tell(tx, made, 'started', 0)
          opened.push(s.key)
        } else {
          // What began it is written down once. By now the signal may no longer reach back that far.
          const detail = 'first' in s.detail ? { ...s.detail, first: open.detail.first ?? null } : s.detail
          const now = (
            await tx.query<AlertRow & { hours: number }>(
              `update alerts set last_seen = now(), title = $2, detail = $3, severity = $5 where id = $1 returning ${COLUMNS}, floor(extract(epoch from now() - opened_at) / 60 / $4::int)::int as hours`,
              [open.id, s.title, JSON.stringify(detail), REMIND_AFTER_MINUTES, s.severity],
            )
          ).rows[0]!
          if (now.hours) await this.#tell(tx, now, 'still going', now.hours)
        }
      })
    }
    return { opened, closed }
  }

  /** The same news is never queued twice for the same address. Whoever said "seen" gets no reminders. */
  async #tell(tx: Transaction, a: AlertRow, kind: 'started' | 'still going' | 'over', n: number) {
    const body = { type: 'alert', what: kind, incident: shown(a) }
    const to = await tx.query<{ id: string }>(
      `select id from subscriptions s where active and (network is null or network = $2)
       and ($3 <> 'over' or exists (select 1 from deliveries where subscription_id = s.id and alert_id = $1))
       and not ($3 = 'still going' and exists (select 1 from seen_alerts where subscription_id = s.id and alert_id = $1))`,
      // Someone who never heard that it began is not told that it ended.
      [a.id, a.network, kind],
    )
    for (const { id } of to.rows)
      await tx.query(
        'insert into deliveries (id, subscription_id, alert_id, kind, n, body) values ($1, $2, $3, $4, $5, $6) on conflict (subscription_id, alert_id, kind, n) do nothing',
        [randomUUID(), id, a.id, kind, n, JSON.stringify(body)],
      )
  }

  /** Newest first. */
  async list(o: { open?: boolean | undefined; network?: string | undefined; before?: string | undefined; limit: number }) {
    return (
      await this.#db.query<AlertRow>(
        `select ${COLUMNS} from alerts where ($1::boolean is null or (closed_at is null) = $1) and ($2::text is null or network = $2) and ($3::timestamptz is null or opened_at < $3) order by opened_at desc limit $4`,
        [o.open ?? null, o.network ?? null, o.before ?? null, o.limit],
      )
    ).rows
  }

  /** Only a hash of the token is kept. */
  async subscribe(id: string, token: string, url: string, network: string | null) {
    await this.#db.query('insert into subscriptions (id, token_hash, url, network) values ($1, $2, $3, $4)', [
      id,
      sha256(token),
      url,
      network,
    ])
  }
  async subscription(id: string, token: string) {
    return (
      (
        await this.#db.query<{ id: string; url: string; network: string | null; active: boolean; created_at: Date }>(
          'select id, url, network, active, created_at from subscriptions where id = $1 and token_hash = $2',
          [id, sha256(token)],
        )
      ).rows[0] ?? null
    )
  }
  async subscribers() {
    return (await this.#db.query<{ n: number }>('select count(*)::int n from subscriptions where active')).rows[0]!.n
  }
  async unsubscribe(id: string) {
    await this.#db.transaction(async tx => {
      for (const table of ['deliveries', 'seen_alerts']) await tx.query(`delete from ${table} where subscription_id = $1`, [id])
      await tx.query('delete from subscriptions where id = $1', [id])
    })
  }
  /** No more reminders about this one. It is still told when it ends. */
  async seen(subscription: string, alert: string) {
    return (
      (
        await this.#db.query(
          'insert into seen_alerts (subscription_id, alert_id) select $1, id from alerts where id = $2 on conflict do nothing returning 1',
          [subscription, alert],
        )
      ).rows.length === 1
    )
  }
  async deliveries(subscription: string) {
    return (
      await this.#db.query<DeliveryRow>(
        'select id, kind, state, attempts, last_error, created_at, body from deliveries where subscription_id = $1 order by created_at desc limit 50',
        [subscription],
      )
    ).rows
  }

  /** Takes what is due. If this worker dies while sending, another try comes a minute later. */
  async due(limit: number): Promise<Delivery[]> {
    return (
      await this.#db.query<Delivery>(
        `update deliveries d set attempts = attempts + 1, next_at = now() + interval '1 minute' from subscriptions s
       where s.id = d.subscription_id and s.active and d.id in (select id from deliveries where state = 'waiting' and next_at <= now() order by next_at limit $1 for update skip locked)
       returning d.id, s.url, d.body, d.attempts`,
        [limit],
      )
    ).rows
  }
  async sent(id: string) {
    await this.#db.query(`update deliveries set state = 'sent', last_error = null where id = $1`, [id])
  }
  /** With no time to try again, it is put aside. Three of those in a row, and we stop sending there. */
  async failed(id: string, why: string, againInSeconds: number | null) {
    if (againInSeconds !== null)
      return void (await this.#db.query(
        `update deliveries set last_error = $2, next_at = now() + make_interval(secs => $3) where id = $1`,
        [id, why, againInSeconds],
      ))
    await this.#db.query(`update deliveries set state = 'given up', last_error = $2 where id = $1`, [id, why])
    await this.#db.query(
      `update subscriptions s set active = false where id = (select subscription_id from deliveries where id = $1)
       and (select count(*) from (select state from deliveries where subscription_id = s.id and state <> 'waiting' order by created_at desc limit 3) last where state = 'given up') = 3`,
      [id],
    )
  }
}

/** The public form of an alert, the same in the list and in a message. */
export const shown = (a: AlertRow) => ({
  id: a.id,
  key: a.key,
  network: a.network,
  place: a.place,
  size: a.size,
  severity: a.severity,
  title: a.title,
  detail: a.detail,
  started: a.opened_at.toISOString(),
  lastSeen: a.last_seen.toISOString(),
  ended: a.closed_at?.toISOString() ?? null,
})
