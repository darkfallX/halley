import { EventEmitter } from 'node:events'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { canMoveRun, canMoveStep, digest, sha256, type RunState, type StepState } from '@orbit/domain'
import { MIGRATIONS } from './schema.ts'

export class Conflict extends Error {}
export class LimitReached extends Error {}

export type RunRequest = { network: string; actor: string; idempotencyKey: string; route: string; params: Record<string, unknown>; steps: string[] }
export type RunEvent = { seq: number; kind: string; at: string; body: Record<string, unknown> }
export type RunRow = {
  id: string
  actor: string
  route: string
  state: RunState
  params: Record<string, string>
  created_at: Date
  report: Record<string, unknown> | null
}
const RUN_COLUMNS = 'id, actor, route, state, params, created_at, report'
export type SavedEvent = { id: string; ledger: number; ledgerClosedAt: string; contractId: string; txHash: string; topic: string[]; value: string }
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
  /** Emits a run's id whenever it has new events. */
  readonly changes = new EventEmitter().setMaxListeners(0)
  constructor(db: PGlite) {
    this.db = db
  }
  close() {
    return this.db.close()
  }

  /** The same key and request always give back the same run. The same key with a different request is a conflict. */
  async createRun(id: string, r: RunRequest, sessionId?: string): Promise<{ id: string; created: boolean }> {
    const requestDigest = digest('run-request', { route: r.route, params: r.params, steps: r.steps })
    return this.#commit(async tx => {
      const made = await tx.query(
        `insert into runs (id, network, actor, idempotency_key, request_digest, route, params, state)
         values ($1, $2, $3, $4, $5, $6, $7, 'REQUESTED') on conflict (network, actor, idempotency_key) do nothing returning id`,
        [id, r.network, r.actor, r.idempotencyKey, requestDigest, r.route, JSON.stringify(r.params)],
      )
      if (!made.rows.length) {
        const old = (await tx.query<{ id: string; request_digest: string }>(
          'select id, request_digest from runs where network = $1 and actor = $2 and idempotency_key = $3',
          [r.network, r.actor, r.idempotencyKey],
        )).rows[0]!
        if (old.request_digest !== requestDigest) throw new Conflict('this key was already used for a different request')
        return { id: old.id, created: false }
      }
      if (sessionId) {
        // Only a genuinely new run costs the session anything.
        const paid = await tx.query('update sessions set runs_left = runs_left - 1 where id = $1 and runs_left > 0 and expires_at > now() returning 1', [sessionId])
        if (!paid.rows.length) throw new LimitReached('this session has no laps left')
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
    return this.#commit(tx => this.#moveRun(tx, id, to, body))
  }

  /** Takes the oldest waiting run. Two workers can never take the same one. */
  claimRun(): Promise<RunRow | null> {
    return this.#commit(async tx => {
      const run = (await tx.query<RunRow>(`select ${RUN_COLUMNS} from runs where state = 'REQUESTED' order by created_at, id limit 1 for update skip locked`)).rows[0]
      if (run) await this.#moveRun(tx, run.id, 'VALIDATING', {})
      return run ?? null
    })
  }

  async run(id: string) {
    const run = (await this.db.query<RunRow>(`select ${RUN_COLUMNS} from runs where id = $1`, [id])).rows[0]
    if (!run) return null
    const steps = (await this.db.query<{ name: string; state: StepState }>('select name, state from steps where run_id = $1 order by seq', [id])).rows
    return { ...run, steps }
  }

  async latestRuns(actor: string, limit: number) {
    return (await this.db.query<RunRow>(`select ${RUN_COLUMNS} from runs where actor = $1 order by created_at desc limit $2`, [actor, limit])).rows
  }

  async runsWaiting() {
    return (await this.db.query<{ n: number }>(`select count(*)::int n from runs where state = 'REQUESTED'`)).rows[0]!.n
  }

  async runsToday() {
    return (await this.db.query<{ n: number }>(`select count(*)::int n from runs where created_at > now() - interval '1 day'`)).rows[0]!.n
  }

  saveResult(id: string, report: object, bundle: Record<string, string>) {
    return this.db.query('update runs set report = $2, bundle = $3 where id = $1', [id, JSON.stringify(report), JSON.stringify(bundle)])
  }

  async bundle(id: string) {
    return (await this.db.query<{ bundle: Record<string, string> | null }>('select bundle from runs where id = $1', [id])).rows[0]?.bundle ?? null
  }

  /** Runs a stopped worker left part way. Waiting runs are not here: they are simply picked up again. */
  async interruptedRuns() {
    return (await this.db.query<{ id: string; state: RunState }>(`select id, state from runs where state in ('VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING')`)).rows
  }

  /** Keeps only a hash of the token, so a leaked database cannot be used to start laps. */
  async createSession(id: string, token: string, runs: number, minutes: number) {
    await this.db.query('delete from sessions where expires_at < now()')
    await this.db.query('insert into sessions values ($1, $2, $3, now() + make_interval(mins => $4))', [id, sha256(token), runs, minutes])
  }

  async session(token: string) {
    return (await this.db.query<{ id: string; runs_left: number }>('select id, runs_left from sessions where token_hash = $1 and expires_at > now()', [sha256(token)])).rows[0] ?? null
  }

  /** Announces saved events. Anything a crash left unannounced goes out on the next call. */
  async deliver() {
    const rows = (await this.db.query<{ run_id: string }>('update outbox set delivered_at = now() where delivered_at is null returning run_id')).rows
    for (const id of new Set(rows.map(r => r.run_id))) this.changes.emit(id)
  }

  moveStep(id: string, seq: number, to: StepState, body: Record<string, unknown> = {}) {
    return this.#commit(tx => this.#moveStep(tx, id, seq, to, body))
  }

  /** Saves the transaction hash before it is sent. Refuses if another one could still land, or if the lease moved on. */
  recordAttempt(id: string, seq: number, a: AttemptInput) {
    return this.#commit(async tx => {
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
    return this.#commit(async tx => {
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
    return (await this.db.query<RunEvent>(`select seq, kind, to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') at, body from events where run_id = $1 and seq > $2 order by seq`, [id, after])).rows
  }

  async saveObservation(network: string, at: string, body: object): Promise<string> {
    const hash = digest('observation', body)
    await this.db.query('insert into observations (network, observed_at, digest, body) values ($1, $2, $3, $4)', [network, at, hash, JSON.stringify(body)])
    return hash
  }

  /** Newest first. */
  async observations<T>(network: string, limit: number) {
    return (await this.db.query<{ digest: string; observed_at: Date; body: T }>('select digest, observed_at, body from observations where network = $1 order by observed_at desc, id desc limit $2', [network, limit])).rows
  }

  /** The events and how far we have read are saved together, so a crash can never skip any. */
  saveEvents(network: string, events: SavedEvent[], nextLedger: number, gap: { from: number; to: number } | null) {
    return this.db.transaction(async tx => {
      for (const e of events) {
        await tx.query('insert into chain_events values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing', [network, e.id, e.ledger, e.ledgerClosedAt, e.contractId, e.txHash, JSON.stringify(e.topic), e.value])
      }
      if (gap) await tx.query('insert into event_gaps values ($1, $2, $3) on conflict do nothing', [network, gap.from, gap.to])
      await tx.query('insert into event_progress values ($1, $2) on conflict (network) do update set next_ledger = greatest(event_progress.next_ledger, excluded.next_ledger)', [network, nextLedger])
    })
  }

  async nextLedger(network: string) {
    return (await this.db.query<{ n: number }>('select next_ledger n from event_progress where network = $1', [network])).rows[0]?.n ?? null
  }

  async saveCapacity(id: string, question: string, body: object) {
    const hash = digest('capacity', body)
    await this.db.query('insert into capacity_reports (id, question, digest, body) values ($1, $2, $3, $4)', [id, question, hash, JSON.stringify(body)])
    return hash
  }

  async capacity<T>(id: string) {
    return (await this.db.query<{ id: string; digest: string; body: T }>('select id, digest, body from capacity_reports where id = $1', [id])).rows[0] ?? null
  }

  async recentCapacity<T>(question: string, seconds: number) {
    return (await this.db.query<{ id: string; digest: string; body: T }>(
      'select id, digest, body from capacity_reports where question = $1 and created_at > now() - make_interval(secs => $2) order by created_at desc limit 1', [question, seconds],
    )).rows[0] ?? null
  }

  async watchSummary(network: string) {
    const [looks, events, gaps] = await Promise.all([
      this.db.query<{ n: number; since: Date | null }>('select count(*)::int n, min(observed_at) since from observations where network = $1', [network]),
      this.db.query<{ n: number }>('select count(*)::int n from chain_events where network = $1', [network]),
      this.db.query<{ from: number; to: number }>('select from_ledger "from", to_ledger "to" from event_gaps where network = $1 order by 1', [network]),
    ])
    return { looks: looks.rows[0]!.n, since: looks.rows[0]!.since, events: events.rows[0]!.n, gaps: gaps.rows }
  }

  /** Uses up one of the session's turns, like a lap does. The same key gives back the same experiment. */
  async createExperiment(id: string, session: string, key: string, scenario: string): Promise<{ id: string; created: boolean }> {
    return this.#commit(async tx => {
      const made = await tx.query('insert into experiments (id, actor, idempotency_key, scenario) values ($1, $2, $3, $4) on conflict (actor, idempotency_key) do nothing returning id', [id, session, key, scenario])
      if (!made.rows.length) {
        const old = (await tx.query<{ id: string; scenario: string }>('select id, scenario from experiments where actor = $1 and idempotency_key = $2', [session, key])).rows[0]!
        if (old.scenario !== scenario) throw new Conflict('that key was already used for a different experiment')
        return { id: old.id, created: false }
      }
      const paid = await tx.query('update sessions set runs_left = runs_left - 1 where id = $1 and runs_left > 0 returning 1', [session])
      if (!paid.rows.length) throw new LimitReached('this session has used all its turns')
      return { id, created: true }
    })
  }
  async claimExperiment() {
    return (await this.db.query<{ id: string; scenario: string }>(
      `update experiments set state = 'running' where id = (select id from experiments where state = 'waiting' order by created_at limit 1) and state = 'waiting' returning id, scenario`,
    )).rows[0] ?? null
  }
  async addMoment(id: string, moment: object) {
    await this.db.query('update experiments set timeline = timeline || $2::jsonb where id = $1', [id, JSON.stringify([moment])])
  }
  async finishExperiment(id: string, state: string, report: object, bundle: Record<string, string> | null) {
    await this.db.query('update experiments set state = $2, report = $3, bundle = $4 where id = $1', [id, state, JSON.stringify(report), bundle && JSON.stringify(bundle)])
  }
  /** Experiments a stopped worker left part way. Their contracts are thrown away, so there is nothing to repair. */
  async dropInterruptedExperiments() {
    return (await this.db.query(`update experiments set state = 'could not finish' where state = 'running' returning id`)).rows.length
  }
  async experiment(id: string) {
    return (await this.db.query<{ id: string; scenario: string; state: string; created_at: Date; timeline: unknown[]; report: unknown; bundle: Record<string, string> | null }>('select id, scenario, state, created_at, timeline, report, bundle from experiments where id = $1', [id])).rows[0] ?? null
  }
  async experimentCounts() {
    return (await this.db.query<{ waiting: number; today: number }>(
      `select count(*) filter (where state in ('waiting', 'running'))::int as waiting, count(*) filter (where created_at > now() - interval '1 day')::int as today from experiments`,
    )).rows[0]!
  }

  async #commit<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    const result = await this.db.transaction(work)
    await this.deliver()
    return result
  }

  async #moveRun(tx: Transaction, id: string, to: RunState, body: Record<string, unknown>) {
    const from = (await tx.query<{ state: RunState }>('select state from runs where id = $1 for update', [id])).rows[0]?.state
    if (!from || !canMoveRun(from, to)) throw new Conflict(`run cannot go from ${from} to ${to}`)
    await tx.query('update runs set state = $2 where id = $1', [id, to])
    await this.#emit(tx, id, 'run.state', { from, to, ...body })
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
