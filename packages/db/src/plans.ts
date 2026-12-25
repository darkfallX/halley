import type { PGlite } from '@electric-sql/pglite'
import { canonical, digest } from '@orbit/domain'
import { Conflict, takeTurn } from './common.ts'
import { type Packed, opened, packedIn } from './packed.ts'

type Approval = { digest: string; place: string; atLeast: string; expires: string }
type Offer = { place: string; code: number; atLeast: string | null }
export type PlanRow = {
  id: string
  actor: string
  state: string
  created_at: Date
  plan: object
  offers: Offer[]
  offer_digest: string | null
  approval: Approval | null
  timeline: unknown[]
  report: unknown
}
const COLUMNS = `id, actor, state, created_at, plan, offers, offer_digest, approval, timeline, report, ${packedIn('experiments')}`

/** Plans of someone's own. They are kept with the experiments, because that is what they are. */
export class Plans {
  readonly #db: PGlite
  constructor(db: PGlite) {
    this.#db = db
  }

  /** With a session it costs one turn. Without one it is a part of a larger run, and nobody is asked to choose. */
  create(
    p:
      | { id: string; actor: string; key: string; terms: object; session: string }
      | { id: string; actor: string; key: string; terms: object; parent: string },
  ): Promise<{ id: string; created: boolean }> {
    return this.#db.transaction(async tx => {
      const parent = 'parent' in p ? p.parent : null
      const made = await tx.query(
        `insert into experiments (id, actor, idempotency_key, scenario, plan, parent_id, unattended) values ($1, $2, $3, 'plan', $4, $5, $6) on conflict (actor, idempotency_key) do nothing returning id`,
        [p.id, p.actor, p.key, JSON.stringify(p.terms), parent, parent !== null],
      )
      if (!made.rows.length) {
        const old = (
          await tx.query<{ id: string; plan: object | null }>(
            'select id, plan from experiments where actor = $1 and idempotency_key = $2',
            [p.actor, p.key],
          )
        ).rows[0]!
        if (canonical(old.plan) !== canonical(p.terms)) throw new Conflict('that key was already used for something else', 'KEY_REUSED')
        return { id: old.id, created: false }
      }
      if ('session' in p) await takeTurn(tx, p.session)
      return { id: p.id, created: true }
    })
  }

  async claim() {
    return (
      (
        await this.#db.query<{ id: string; plan: object; unattended: boolean }>(
          `update experiments set state = 'running' where id = (select id from experiments where state = 'waiting' and plan is not null order by created_at limit 1) and state = 'waiting' returning id, plan, unattended`,
        )
      ).rows[0] ?? null
    )
  }

  async get(id: string) {
    const found = `select ${COLUMNS} from experiments where id = $1 and plan is not null`
    const row = (await this.#db.query<Packed<PlanRow>>(found, [id])).rows[0]
    return row ? opened<PlanRow>(row) : null
  }

  /** The digest names the plan, every offer and nothing else, so an approval cannot be moved to anything different. */
  async offer(id: string, offers: Offer[], ask: boolean) {
    const row = await this.get(id)
    const hash = digest('offers', { id, plan: row!.plan, offers })
    await this.#db.query(`update experiments set offers = $2, offer_digest = $3, state = $4 where id = $1`, [
      id,
      JSON.stringify(offers),
      hash,
      ask ? 'your turn' : 'running',
    ])
  }

  /** Only the one who made the plan can approve it, and only a place that the guard allows. A new approval replaces the last. */
  async approve(id: string, actor: string, asked: { digest: string; place: string }, seconds: number): Promise<Approval> {
    return this.#db.transaction(async tx => {
      const row = (
        await tx.query<PlanRow & { go: boolean }>(
          `select ${COLUMNS}, go from experiments where id = $1 and actor = $2 and plan is not null for update`,
          [id, actor],
        )
      ).rows[0]
      if (!row) throw new Conflict('this is not a plan of yours', 'NOT_APPROVED')
      if (row.state !== 'your turn' || row.go) throw new Conflict('this plan is not waiting for a decision', 'NOT_APPROVED')
      if (row.offer_digest !== asked.digest) throw new Conflict('that is not what this plan offers now', 'NOT_APPROVED')
      const offer = row.offers.find(o => o.place === asked.place)
      if (!offer || offer.code || !offer.atLeast) throw new Conflict('the guard does not allow that place', 'NOT_APPROVED')
      const approval = {
        digest: asked.digest,
        place: asked.place,
        atLeast: offer.atLeast,
        expires: new Date(Date.now() + seconds * 1_000).toISOString(),
      }
      await tx.query('update experiments set approval = $2 where id = $1', [id, JSON.stringify(approval)])
      return approval
    })
  }

  /** Uses the approval up. It works once, and never after the approval has expired. */
  async execute(id: string, actor: string) {
    const done = await this.#db.query(
      `update experiments set go = true, state = 'running' where id = $1 and actor = $2 and state = 'your turn' and not go and approval is not null and (approval->>'expires')::timestamptz > now() returning 1`,
      [id, actor],
    )
    if (!done.rows.length) throw new Conflict('there is no approval to use. It may have expired, or been used already', 'NOT_APPROVED')
  }

  /** What was approved, once it is meant to happen. */
  async choice(id: string) {
    return (
      (await this.#db.query<{ approval: Approval }>('select approval from experiments where id = $1 and go', [id])).rows[0]?.approval ??
      null
    )
  }

  /** Nobody chose in time. False means that they just did after all. */
  async stopWaiting(id: string) {
    return (
      (await this.#db.query(`update experiments set state = 'running' where id = $1 and state = 'your turn' and not go returning 1`, [id]))
        .rows.length === 1
    )
  }

  async counts() {
    return (
      await this.#db.query<{ waiting: number; today: number }>(
        `select count(*) filter (where state in ('waiting', 'running', 'your turn'))::int as waiting, count(*) filter (where created_at > now() - interval '1 day')::int as today from experiments where plan is not null and parent_id is null`,
      )
    ).rows[0]!
  }

  /** Newest first. Only plans that ended with an answer. */
  async finished(limit: number) {
    return (
      await this.#db.query<Packed<PlanRow>>(
        `select ${COLUMNS} from experiments where plan is not null and state in ('as expected', 'not as expected') order by created_at desc limit $1`,
        [limit],
      )
    ).rows.map(opened<PlanRow>)
  }
}
