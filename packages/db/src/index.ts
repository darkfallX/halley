import { PGlite, type Transaction } from '@electric-sql/pglite'
import { canMoveRun, canMoveStep, digest, type RunState, type StepState } from '@orbit/domain'
import { MIGRATIONS } from './schema.ts'

export class Conflict extends Error {}

export type RunRequest = { network: string; actor: string; idempotencyKey: string; route: string; params: Record<string, unknown>; steps: string[] }
export type RunEvent = { seq: number; kind: string; body: Record<string, unknown> }
export type AttemptInput = { network: string; hash: string; source: string; generation: number; validUntil: number }

/** PostgreSQL running inside this process. Pass a folder to keep the data. */
export async function openStore(folder?: string) {
  const db = folder ? new PGlite(folder) : new PGlite()
  await db.exec('create table if not exists migrations (n int primary key)')
  for (const [n, sql] of MIGRATIONS.entries()) {
    await db.transaction(async tx => {
      if ((await tx.query('select 1 from migrations where n = $1', [n])).rows.length) return
      await tx.exec(sql)
      await tx.query('insert into migrations values ($1)', [n])
    })
  }
  return new Store(db)
}

export class Store {
  readonly db: PGlite
  constructor(db: PGlite) {
    this.db = db
  }
  close() {
    return this.db.close()
  }

  /** The same key and request always give back the same run. The same key with a different request is a conflict. */
  async createRun(id: string, r: RunRequest): Promise<{ id: string; created: boolean }> {
    const requestDigest = digest('run-request', { route: r.route, params: r.params, steps: r.steps })
    return this.db.transaction(async tx => {
      const made = await tx.query(
        `insert into runs (id, network, actor, idempotency_key, request_digest, route, state)
         values ($1, $2, $3, $4, $5, $6, 'REQUESTED') on conflict (network, actor, idempotency_key) do nothing returning id`,
        [id, r.network, r.actor, r.idempotencyKey, requestDigest, r.route],
      )
      if (!made.rows.length) {
        const old = (await tx.query<{ id: string; request_digest: string }>(
          'select id, request_digest from runs where network = $1 and actor = $2 and idempotency_key = $3',
          [r.network, r.actor, r.idempotencyKey],
        )).rows[0]!
        if (old.request_digest !== requestDigest) throw new Conflict('this key was already used for a different request')
        return { id: old.id, created: false }
      }
      for (const [seq, name] of r.steps.entries()) await tx.query('insert into steps (run_id, seq, name) values ($1, $2, $3)', [id, seq, name])
      await this.#emit(tx, id, 'run.requested', { route: r.route })
      return { id, created: true }
    })
  }

  async runState(id: string): Promise<RunState> {
    const row = (await this.db.query<{ state: RunState }>('select state from runs where id = $1', [id])).rows[0]
    if (!row) throw new Error(`no such run: ${id}`)
    return row.state
  }

  /** The state change, its event and the outgoing message are saved together or not at all. */
  moveRun(id: string, to: RunState, body: Record<string, unknown> = {}) {
    return this.db.transaction(async tx => {
      const from = (await tx.query<{ state: RunState }>('select state from runs where id = $1 for update', [id])).rows[0]?.state
      if (!from || !canMoveRun(from, to)) throw new Conflict(`run cannot go from ${from} to ${to}`)
      await tx.query('update runs set state = $2 where id = $1', [id, to])
      await this.#emit(tx, id, 'run.state', { from, to, ...body })
    })
  }

  moveStep(id: string, seq: number, to: StepState, body: Record<string, unknown> = {}) {
    return this.db.transaction(tx => this.#moveStep(tx, id, seq, to, body))
  }

  /** Saves the transaction hash before it is sent. Refuses if another one could still land, or if the lease moved on. */
  recordAttempt(id: string, seq: number, a: AttemptInput) {
    return this.db.transaction(async tx => {
      const lease = (await tx.query<{ generation: number }>('select generation from leases where name = $1 and expires_at > now() for update', [a.source])).rows[0]
      if (lease?.generation !== a.generation) throw new Conflict('this worker no longer controls the account')
      const open = await tx.query(`select 1 from attempts where run_id = $1 and seq = $2 and outcome in ('pending', 'success')`, [id, seq])
      if (open.rows.length) throw new Conflict('this step already has a transaction that may have landed')
      await tx.query(
        'insert into attempts (network, tx_hash, run_id, seq, source_account, generation, valid_until) values ($1, $2, $3, $4, $5, $6, $7)',
        [a.network, a.hash, id, seq, a.source, a.generation, a.validUntil],
      )
      await this.#moveStep(tx, id, seq, 'SUBMITTED', { hash: a.hash })
    })
  }

  settleAttempt(id: string, seq: number, hash: string, outcome: 'success' | 'failed' | 'expired', ledger?: number) {
    return this.db.transaction(async tx => {
      const done = await tx.query(`update attempts set outcome = $4, ledger = $5 where run_id = $1 and seq = $2 and tx_hash = $3 and outcome = 'pending' returning 1`, [id, seq, hash, outcome, ledger ?? null])
      if (!done.rows.length) throw new Conflict('that attempt is not waiting for a result')
      await this.#moveStep(tx, id, seq, outcome === 'success' ? 'CONFIRMED' : outcome === 'failed' ? 'REJECTED_ONCHAIN' : 'EXPIRED', { hash, ...(ledger ? { ledger } : {}) })
    })
  }

  /** What a restarted worker must look up before it may do anything else. */
  async openAttempts() {
    return (await this.db.query<{ run_id: string; seq: number; tx_hash: string; valid_until: number }>(
      `select run_id, seq, tx_hash, valid_until from attempts where outcome = 'pending' order by run_id, seq`,
    )).rows
  }

  /** Returns a generation number, or null if someone else holds it. A takeover always gets a higher number. */
  async lease(name: string, holder: string, seconds: number): Promise<number | null> {
    const row = (await this.db.query<{ generation: number }>(
      `insert into leases values ($1, $2, 1, now() + make_interval(secs => $3))
       on conflict (name) do update set
         generation = leases.generation + case when leases.holder = excluded.holder and leases.expires_at > now() then 0 else 1 end,
         holder = excluded.holder, expires_at = excluded.expires_at
       where leases.holder = excluded.holder or leases.expires_at <= now()
       returning generation`,
      [name, holder, seconds],
    )).rows[0]
    return row?.generation ?? null
  }

  async events(id: string, after = -1): Promise<RunEvent[]> {
    return (await this.db.query<RunEvent>('select seq, kind, body from events where run_id = $1 and seq > $2 order by seq', [id, after])).rows
  }

  async #moveStep(tx: Transaction, id: string, seq: number, to: StepState, body: Record<string, unknown>) {
    const from = (await tx.query<{ state: StepState }>('select state from steps where run_id = $1 and seq = $2 for update', [id, seq])).rows[0]?.state
    if (!from || !canMoveStep(from, to)) throw new Conflict(`step cannot go from ${from} to ${to}`)
    await tx.query('update steps set state = $3 where run_id = $1 and seq = $2', [id, seq, to])
    await this.#emit(tx, id, 'step.state', { step: seq, from, to, ...body })
  }

  async #emit(tx: Transaction, id: string, kind: string, body: Record<string, unknown>) {
    await tx.query('select 1 from runs where id = $1 for update', [id])
    const seq = (await tx.query<{ seq: number }>(
      'insert into events (run_id, seq, kind, body) select $1, coalesce(max(seq) + 1, 0), $2, $3 from events where run_id = $1 returning seq',
      [id, kind, JSON.stringify(body)],
    )).rows[0]!.seq
    await tx.query('insert into outbox (run_id, event_seq) values ($1, $2)', [id, seq])
  }
}
