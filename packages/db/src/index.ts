import { EventEmitter } from 'node:events'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { RUN_NEXT, canMoveRun, canMoveStep, digest, sha256, type RunState, type StepState } from '@orbit/domain'
import { Alerts } from './alerts.ts'
import { AWAY } from './away.ts'
import { type Left, backUp, diskOf, writeDown } from './backup.ts'
import { Conflict, takeTurn } from './common.ts'
import { claim } from './lock.ts'
import { MarksStore } from './marks.ts'
import { operations } from './operations.ts'
import { type Packed, type Step, opened, packedIn, unpack } from './packed.ts'
import { Plans } from './plans.ts'
import { RoundsStore } from './rounds.ts'
import { MIGRATIONS } from './schema.ts'
import { StampsStore } from './stamps.ts'
import { SMALL_LOG, SMALL_SHELF, tidy } from './tidy.ts'

export { Conflict, LimitReached } from './common.ts'
export { type AlertRow, type Delivery, type DeliveryRow, shown as shownAlert } from './alerts.ts'
export type { PlanRow } from './plans.ts'
export type { RoundEnd, RoundRow } from './rounds.ts'
export type { MarkCount, MarkRow, PriceNote } from './marks.ts'
export type { StampRow } from './stamps.ts'
export { backups, restore } from './backup.ts'
export { type OperationsReport, type Times, times } from './operations.ts'

export type RunRequest = {
  network: string
  actor: string
  idempotencyKey: string
  route: string
  params: Record<string, unknown>
  steps: string[] /** The run this one is a part of. */
  parent?: string
}
export type RunEvent = { seq: number; kind: string; at: string; body: Record<string, unknown> }
export type RunRow = {
  id: string
  actor: string
  route: string
  state: RunState
  params: Record<string, string>
  parent_id: string | null
  cancelled: boolean
  created_at: Date
  report: Record<string, unknown> | null
}
const RUN_COLUMNS = `id, actor, route, state, params, parent_id, cancelled, created_at, report, ${packedIn('runs')}`
export type Part = {
  id: string
  name: string
  kind: 'run' | 'plan'
  state: string
  report: Record<string, unknown> | null
  bundle: Record<string, string> | null
}
export type SavedEvent = {
  id: string
  ledger: number
  ledgerClosedAt: string
  contractId: string
  txHash: string
  topic: string[]
  value: string
}
export type CrossingRow = {
  run_id: string
  seq: number
  direction: string
  source_tx: string
  amount: string
  recipient: string
  message: string | null
  attestation: string | null
  delivered_tx: string | null
  state: 'left' | 'approved' | 'arrived'
  created_at: Date
}
export type OrderRow = {
  id: string
  item: string
  price: string
  payer: string | null
  payment_digest: string | null
  state: 'open' | 'paying' | 'paid'
  tx_hash: string | null
  answer: Record<string, string> | null /** The last ledger in which the payment could still happen. */
  valid_until: number | null
}
export type AttemptInput = { network: string; hash: string; source: string; generation: number; validUntil: number }

/** PostgreSQL running inside this process. Pass a folder to keep the data. */
export async function openStore(folder?: string) {
  const letGo = folder ? claim(folder) : () => {}
  const db = new PGlite({ ...(folder && { dataDir: folder }), startParams: [...PGlite.defaultStartParams, ...SMALL_LOG, ...SMALL_SHELF] })
  await db.exec('create table if not exists migrations (n int primary key)')
  for (const [n, sql] of MIGRATIONS.entries()) {
    await db.transaction(async tx => {
      if ((await tx.query('select 1 from migrations where n = $1', [n])).rows.length) return
      await tx.exec(sql)
      await tx.query('insert into migrations values ($1)', [n])
    })
  }
  return new Store(db, letGo, folder)
}

export class Store {
  readonly db: PGlite
  /** Emits a run's id whenever it has new events. */
  readonly changes = new EventEmitter().setMaxListeners(0)
  readonly plans: Plans
  readonly alerts: Alerts
  readonly rounds: RoundsStore
  readonly stamps: StampsStore
  readonly marks: MarksStore
  readonly #letGo: () => void
  readonly #folder: string | undefined
  readonly #kept = { runs: new Map<string, Promise<unknown>>(), looks: new Map<string, Promise<unknown>>() }
  constructor(db: PGlite, letGo = () => {}, folder?: string) {
    this.db = db
    this.#letGo = letGo
    this.#folder = folder
    this.plans = new Plans(db)
    this.alerts = new Alerts(db)
    this.rounds = new RoundsStore(db)
    this.stamps = new StampsStore(db)
    this.marks = new MarksStore(db)
  }
  /**
   * An answer that is asked for again and again, although it changes only when something is written. Everything the database is
   * told goes in one line, so an answer asked for after a write has begun always holds that write.
   */
  #keep<T>(of: 'runs' | 'looks', question: string, ask: () => Promise<T>): Promise<T> {
    const kept = this.#kept[of]
    const known = kept.get(question) as Promise<T> | undefined
    if (known) return known
    const answer = ask()
    kept.set(question, answer)
    answer.catch(() => kept.get(question) === answer && kept.delete(question))
    return answer
  }
  /** Meant for every write to these tables. Whoever writes to them without the store has to say so too. */
  forget(...of: ('runs' | 'looks')[]) {
    for (const one of of) this.#kept[one].clear()
  }
  async close() {
    await this.db.close()
    this.#letGo()
  }

  /** The same key and request always give back the same run. The same key with a different request is a conflict. */
  async createRun(id: string, r: RunRequest, sessionId?: string): Promise<{ id: string; created: boolean }> {
    const requestDigest = digest('run-request', { route: r.route, params: r.params, steps: r.steps })
    return this.#commit(async tx => {
      const made = await tx.query(
        `insert into runs (id, network, actor, idempotency_key, request_digest, route, params, parent_id, state)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'REQUESTED') on conflict (network, actor, idempotency_key) do nothing returning id`,
        [id, r.network, r.actor, r.idempotencyKey, requestDigest, r.route, JSON.stringify(r.params), r.parent ?? null],
      )
      if (!made.rows.length) {
        const old = (
          await tx.query<{ id: string; request_digest: string }>(
            'select id, request_digest from runs where network = $1 and actor = $2 and idempotency_key = $3',
            [r.network, r.actor, r.idempotencyKey],
          )
        ).rows[0]!
        if (old.request_digest !== requestDigest) throw new Conflict('this key was already used for a different request', 'KEY_REUSED')
        return { id: old.id, created: false }
      }
      this.forget('runs')
      // Only a genuinely new run costs the session anything.
      if (sessionId) await takeTurn(tx, sessionId)
      for (const [seq, name] of r.steps.entries())
        await tx.query('insert into steps (run_id, seq, name) values ($1, $2, $3)', [id, seq, name])
      await this.#emit(tx, id, 'run.requested', { route: r.route })
      return { id, created: true }
    })
  }

  /** Adds something worth keeping to a run's story. */
  note(id: string, kind: string, body: Record<string, unknown>) {
    return this.#commit(tx => this.#emit(tx, id, kind, body))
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

  /** Takes the oldest waiting run on these routes. Two workers can never take the same one. */
  async claimRun(routes: string[]): Promise<RunRow | null> {
    if (!(await this.runsWaiting(routes, true))) return null
    return this.#commit(async tx => {
      const run = (
        await tx.query<Packed<RunRow>>(
          `select ${RUN_COLUMNS} from runs where state = 'REQUESTED' and route = any($1) order by created_at, id limit 1 for update skip locked`,
          [routes],
        )
      ).rows[0]
      if (run) await this.#moveRun(tx, run.id, 'VALIDATING', {})
      return run ? opened(run) : null
    })
  }

  async run(id: string) {
    const found = (await this.db.query<Packed<RunRow>>(`select ${RUN_COLUMNS} from runs where id = $1`, [id])).rows[0]
    if (!found) return null
    const { packed, pattern, ...run } = found
    if (packed) {
      const { report, steps } = unpack(packed, pattern)
      return { ...run, report, steps }
    }
    return { ...run, steps: (await this.db.query<Step>('select name, state from steps where run_id = $1 order by seq', [id])).rows }
  }

  latestRuns(actor: string, limit: number): Promise<readonly RunRow[]> {
    const found = `select ${RUN_COLUMNS} from runs where actor = $1 order by created_at desc limit $2`
    return this.#keep('runs', `${actor} ${limit}`, async () =>
      (await this.db.query<Packed<RunRow>>(found, [actor, limit])).rows.map(opened<RunRow>),
    )
  }

  /** The newest finished runs of each route, whoever started them. */
  async history(each: number) {
    return (
      await this.db.query<{ id: string; route: string; state: RunState; created_at: Date; seconds: number | null }>(
        `select id, route, state, created_at, coalesce((facts->>'trip')::numeric,
         (select extract(epoch from max(e.created_at) - min(e.created_at) filter (where e.seq > 0)) from events e where e.run_id = latest.id))::int as seconds
       from (select id, route, state, created_at, facts, row_number() over (partition by route order by created_at desc) as n from runs where state = any($2) and not cancelled) latest
       where n <= $1 order by route, created_at desc`,
        [
          each,
          Object.entries(RUN_NEXT)
            .filter(([s, to]) => !to.length || s === 'RECOVERY_REQUIRED')
            .map(([s]) => s),
        ],
      )
    ).rows
  }

  /** Stops a route until a person has looked. The first reason is kept. */
  async hold(route: string, run: string, why: string) {
    await this.db.query('insert into holds (route, run_id, why) values ($1, $2, $3) on conflict do nothing', [route, run, why])
  }
  async held(route: string): Promise<{ run: string; why: string; since: string } | null> {
    const row = (
      await this.db.query<{ run_id: string; why: string; since: Date }>('select run_id, why, since from holds where route = $1', [route])
    ).rows[0]
    return row ? { run: row.run_id, why: row.why, since: row.since.toISOString() } : null
  }
  async resume(route: string): Promise<boolean> {
    return (await this.db.query('delete from holds where route = $1 returning 1', [route])).rows.length === 1
  }

  // The parts of a larger run are not counted, unless `parts` is true: its owner was already counted once.
  async runsWaiting(routes: string[], parts = false) {
    return (
      await this.db.query<{ n: number }>(
        `select count(*)::int n from runs where state = 'REQUESTED' and (parent_id is null or $2) and route = any($1)`,
        [routes, parts],
      )
    ).rows[0]!.n
  }

  /** `notBy` leaves out what one actor started, such as our own scheduled runs. */
  async runsToday(routes: string[], notBy = '') {
    return (
      await this.db.query<{ n: number }>(
        `select count(*)::int n from runs where created_at > now() - interval '1 day' and parent_id is null and route = any($1) and actor <> $2`,
        [routes, notBy],
      )
    ).rows[0]!.n
  }
  /** Everything that one actor started since then, oldest first. */
  async runsSince(actor: string, from: Date) {
    const found = `select ${RUN_COLUMNS} from runs where actor = $1 and created_at >= $2 order by created_at`
    return (await this.db.query<Packed<RunRow>>(found, [actor, from])).rows.map(opened<RunRow>)
  }

  /** Since the first run of one actor: how many were due, one in each slot, how many got home, and how many never left. */
  async record(actor: string, everyMinutes: number, now = Date.now()) {
    const slotOf = (at: number) => Math.floor(at / (everyMinutes * 60_000))
    const { since, home, started } = (
      await this.db.query<{ since: Date | null; home: number; started: number }>(
        `select min(created_at) since, count(distinct slot) filter (where state = 'COMPLETED' and slot < $3)::int home,
           count(distinct slot) filter (where slot < $3)::int started
         from (select created_at, state, floor(extract(epoch from created_at) / $2) slot from runs where actor = $1) all_of_them`,
        [actor, everyMinutes * 60, slotOf(now)],
      )
    ).rows[0]!
    if (!since) return null
    const due = slotOf(now) - slotOf(since.getTime())
    return { since: since.toISOString(), due, home, neverLeft: due - started }
  }

  saveResult(id: string, report: object, bundle: Record<string, string>) {
    this.forget('runs')
    return this.db.query('update runs set report = $2, bundle = $3 where id = $1', [id, JSON.stringify(report), JSON.stringify(bundle)])
  }

  async bundle(id: string) {
    const row = (await this.db.query<Packed<Pick<Part, 'bundle'>>>(`select bundle, ${packedIn('runs')} from runs where id = $1`, [id]))
      .rows[0]
    return row ? opened<Pick<Part, 'bundle'>>(row).bundle : null
  }

  /** Runs a stopped worker left part way. Waiting runs are not here: they are simply picked up again. */
  async interruptedRuns() {
    return (
      await this.db.query<{ id: string; route: string; state: RunState }>(
        `select id, route, state from runs where state in ('VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING') order by created_at`,
      )
    ).rows
  }

  /** Is there anything that a worker could take up? One small question, so that it can be asked every few seconds. */
  async workWaiting(): Promise<boolean> {
    return (
      await this.db.query<{ any: boolean }>(
        `select exists (select from runs where state = 'REQUESTED' or (route = 'R10' and state in ('VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING')))
           or exists (select from experiments where state = 'waiting') as any`,
      )
    ).rows[0]!.any
  }

  /** Laps that have ended while their dollar may still be away. */
  async strandedLaps() {
    return (await this.db.query<{ id: string }>(`select id from runs r where ${AWAY} order by created_at`)).rows.map(r => r.id)
  }

  /** One more step for a lap that has ended. Not while something it sent may still land: until then, nobody knows what is left to do. */
  addStep(id: string, name: string): Promise<number> {
    return this.#commit(async tx => {
      await tx.query('select from runs where id = $1 for update', [id])
      const open = await tx.query(`select 1 from attempts where run_id = $1 and outcome = 'pending'`, [id])
      if (open.rows.length) throw new Conflict('this run sent something that may still land')
      const made = await tx.query<{ seq: number }>(
        'insert into steps (run_id, seq, name) select $1, max(seq) + 1, $2 from steps where run_id = $1 returning seq',
        [id, name],
      )
      return made.rows[0]!.seq
    })
  }

  /** The parts of a larger run, by the name each was given when it was started. The first to start comes first. */
  async partsOf(id: string) {
    return (
      await this.db.query<Packed<Part>>(
        `select id, name, kind, state, report, bundle, packed, pattern from (
           select id, idempotency_key as name, 'run' as kind, state, report, bundle, ${packedIn('runs')}, created_at from runs where parent_id = $1
           union all
           select id::text, idempotency_key, 'plan', state, report, bundle, ${packedIn('experiments')}, created_at from experiments where parent_id = $1
         ) parts order by created_at, name`,
        [id],
      )
    ).rows.map(opened<Part>)
  }

  /**
   * A waiting run is closed at once. A larger run starts nothing more, and what has already started is seen through.
   * Null means that it is too late: a dollar on its way is never dropped half way.
   */
  cancelRun(id: string, session: string): Promise<'closed' | 'starts nothing more' | null> {
    return this.#commit(async tx => {
      const run = (
        await tx.query<{ state: RunState; route: string }>('select state, route from runs where id = $1 and actor = $2 for update', [
          id,
          session,
        ])
      ).rows[0]
      if (run?.state === 'REQUESTED') {
        await this.#moveRun(tx, id, 'VALIDATING', {})
        await this.#moveRun(tx, id, 'BLOCKED', { reason: 'cancelled before it started' })
      } else if (run?.route !== 'R10' || RUN_NEXT[run.state].length === 0) return null
      this.forget('runs')
      await tx.query('update runs set cancelled = true where id = $1', [id])
      return run.state === 'REQUESTED' ? 'closed' : 'starts nothing more'
    })
  }

  /** Keeps only a hash of the token, so a leaked database cannot be used to start laps. */
  async createSession(id: string, token: string, runs: number, minutes: number) {
    await this.db.query('delete from sessions where expires_at < now()')
    await this.db.query('insert into sessions values ($1, $2, $3, now() + make_interval(mins => $4))', [id, sha256(token), runs, minutes])
  }

  async session(token: string) {
    return (
      (
        await this.db.query<{ id: string; runs_left: number }>(
          'select id, runs_left from sessions where token_hash = $1 and expires_at > now()',
          [sha256(token)],
        )
      ).rows[0] ?? null
    )
  }

  /** Announces saved events. Anything a crash left unannounced goes out on the next call. */
  async deliver() {
    const rows = (
      await this.db.query<{ run_id: string }>('update outbox set delivered_at = now() where delivered_at is null returning run_id')
    ).rows
    for (const id of new Set(rows.map(r => r.run_id))) this.changes.emit(id)
  }

  moveStep(id: string, seq: number, to: StepState, body: Record<string, unknown> = {}) {
    return this.#commit(tx => this.#moveStep(tx, id, seq, to, body))
  }

  /** Saves the transaction hash before it is sent. Refuses if another one could still land, or if the lease moved on. */
  recordAttempt(id: string, seq: number, a: AttemptInput) {
    return this.#commit(async tx => {
      const lease = (
        await tx.query<{ generation: number }>('select generation from leases where name = $1 and expires_at > now() for update', [
          a.source,
        ])
      ).rows[0]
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

  /** The newest ledger in which a payment of ours settled. */
  async lastSettled(): Promise<number | null> {
    return (await this.db.query<{ ledger: number | null }>('select max(ledger)::int ledger from attempts')).rows[0]!.ledger
  }

  settleAttempt(id: string, seq: number, hash: string, outcome: 'success' | 'failed' | 'expired', ledger?: number) {
    return this.#commit(async tx => {
      const done = await tx.query(
        `update attempts set outcome = $4, ledger = $5 where run_id = $1 and seq = $2 and tx_hash = $3 and outcome = 'pending' returning 1`,
        [id, seq, hash, outcome, ledger ?? null],
      )
      if (!done.rows.length) throw new Conflict('that attempt is not waiting for a result')
      await this.#moveStep(tx, id, seq, outcome === 'success' ? 'CONFIRMED' : outcome === 'failed' ? 'REJECTED_ONCHAIN' : 'EXPIRED', {
        hash,
        ...(ledger ? { ledger } : {}),
      })
    })
  }

  /** What a restarted worker must look up before it may do anything else. */
  async openAttempts(network: string) {
    return (
      await this.db.query<{ run_id: string; seq: number; tx_hash: string; valid_until: number }>(
        `select run_id, seq, tx_hash, valid_until from attempts where outcome = 'pending' and network = $1 order by run_id, seq`,
        [network],
      )
    ).rows
  }

  /** Seconds since the oldest transaction that still has no answer was sent. Null when there is none. */
  async longestWait() {
    return (
      await this.db.query<{ s: number | null }>(
        `select max(extract(epoch from now() - e.created_at))::float8 s from attempts a
       join events e on e.run_id = a.run_id and e.kind = 'step.state' and e.body->>'to' = 'SUBMITTED' and e.body->>'hash' = a.tx_hash where a.outcome = 'pending'`,
      )
    ).rows[0]!.s
  }

  /** Returns a generation number, or null if someone else holds it. A takeover always gets a higher number. */
  async lease(name: string, holder: string, seconds: number): Promise<number | null> {
    const row = (
      await this.db.query<{ generation: number }>(
        `insert into leases values ($1, $2, 1, now() + make_interval(secs => $3))
       on conflict (name) do update set
         generation = leases.generation + case when leases.holder = excluded.holder and leases.expires_at > now() then 0 else 1 end,
         holder = excluded.holder, expires_at = excluded.expires_at
       where leases.holder = excluded.holder or leases.expires_at <= now()
       returning generation`,
        [name, holder, seconds],
      )
    ).rows[0]
    return row?.generation ?? null
  }

  /** Gives back every account this run was using, for the next one. Only when nothing it sent is still in the air. */
  async release(holder: string) {
    await this.db.query('update leases set expires_at = now() where holder = $1', [holder])
  }

  async events(id: string, after = -1): Promise<RunEvent[]> {
    const { rows } = await this.db.query<RunEvent>(
      `select seq, kind, to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') at, body from events where run_id = $1 and seq > $2 order by seq`,
      [id, after],
    )
    if (rows[0]?.seq === after + 1) return rows
    // The first ones of an old run are let go, because its signed receipt has them too. See `tidy`.
    const old = (await this.db.query<Packed<object>>(`select ${packedIn('runs')} from runs where id = $1 and let_go > $2`, [id, after + 1]))
      .rows[0]
    if (!old?.packed) return rows
    const signed = unpack(old.packed, old.pattern)
      .bundle['events.ndjson']!.split('\n')
      .flatMap(line => (line ? (JSON.parse(line) as RunEvent) : []))
    return [...signed.filter(e => e.seq > after), ...rows]
  }

  async saveObservation(network: string, at: string, body: object): Promise<string> {
    const hash = digest('observation', body)
    this.forget('looks')
    await this.db.query('insert into observations (network, observed_at, digest, body) values ($1, $2, $3, $4)', [
      network,
      at,
      hash,
      JSON.stringify(body),
    ])
    return hash
  }

  /** Newest first. */
  observations<T>(network: string, limit: number): Promise<readonly { digest: string; observed_at: Date; body: T }[]> {
    const newest = 'select digest, observed_at, body from observations where network = $1 order by observed_at desc, id desc limit $2'
    return this.#keep(
      'looks',
      `${network} ${limit}`,
      async () => (await this.db.query<{ digest: string; observed_at: Date; body: T }>(newest, [network, limit])).rows,
    )
  }

  /** The events and how far we have read are saved together, so a crash can never skip any. */
  saveEvents(network: string, events: SavedEvent[], nextLedger: number, gap: { from: number; to: number } | null) {
    this.forget('looks')
    return this.db.transaction(async tx => {
      for (const e of events) {
        await tx.query('insert into chain_events values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing', [
          network,
          e.id,
          e.ledger,
          e.ledgerClosedAt,
          e.contractId,
          e.txHash,
          JSON.stringify(e.topic),
          e.value,
        ])
      }
      if (gap) await tx.query('insert into event_gaps values ($1, $2, $3) on conflict do nothing', [network, gap.from, gap.to])
      await tx.query(
        'insert into event_progress values ($1, $2) on conflict (network) do update set next_ledger = greatest(event_progress.next_ledger, excluded.next_ledger)',
        [network, nextLedger],
      )
    })
  }

  async nextLedger(network: string) {
    return (await this.db.query<{ n: number }>('select next_ledger n from event_progress where network = $1', [network])).rows[0]?.n ?? null
  }

  async saveCapacity(id: string, question: string, body: object) {
    const hash = digest('capacity', body)
    await this.db.query('insert into capacity_reports (id, question, digest, body) values ($1, $2, $3, $4)', [
      id,
      question,
      hash,
      JSON.stringify(body),
    ])
    return hash
  }

  async capacity<T>(id: string) {
    return (
      (await this.db.query<{ id: string; digest: string; body: T }>('select id, digest, body from capacity_reports where id = $1', [id]))
        .rows[0] ?? null
    )
  }

  async recentCapacity<T>(question: string, seconds: number) {
    return (
      (
        await this.db.query<{ id: string; digest: string; body: T }>(
          'select id, digest, body from capacity_reports where question = $1 and created_at > now() - make_interval(secs => $2) order by created_at desc limit 1',
          [question, seconds],
        )
      ).rows[0] ?? null
    )
  }

  /** A whole copy of the database, made while it keeps working. */
  async backUp(into: string, keep: number, measure?: typeof diskOf) {
    if (!this.#folder) throw new Error('a database that is only in memory cannot be copied')
    return backUp(this.db, this.#folder, into, keep, measure)
  }
  /** Keeps the disk from filling up. Meant for every hour. */
  tidy(now?: Date) {
    return tidy(this.db, now).finally(() => this.forget('looks'))
  }
  /** Bytes left on the disk that holds the database, and how many there are. Null if it is only in memory. */
  async disk() {
    return this.#folder ? diskOf(this.#folder) : null
  }

  /** How everything has been running since then. */
  operations(from: Date, everyMinutes: number | null, to?: Date) {
    return operations(this.db, from, everyMinutes, to)
  }

  /** Saved before the money leaves, so that it can never be lost sight of. */
  async saveCrossing(c: Left) {
    if (this.#folder) await writeDown(this.#folder, c)
    await this.db.query('insert into crossings (run_id, seq, direction, source_tx, amount, recipient) values ($1, $2, $3, $4, $5, $6)', [
      c.runId,
      c.seq,
      c.direction,
      c.sourceTx,
      c.amount,
      c.recipient,
    ])
  }
  async approveCrossing(sourceTx: string, message: string, attestation: string) {
    await this.db.query(`update crossings set message = $2, attestation = $3, state = 'approved' where source_tx = $1 and state = 'left'`, [
      sourceTx,
      message,
      attestation,
    ])
  }
  async finishCrossing(sourceTx: string, deliveredTx: string | null) {
    await this.db.query(`update crossings set state = 'arrived', delivered_tx = coalesce($2, delivered_tx) where source_tx = $1`, [
      sourceTx,
      deliveredTx,
    ])
  }
  /** Only for one that is proven never to have left. */
  async dropCrossing(sourceTx: string) {
    await this.db.query(`delete from crossings where source_tx = $1 and state = 'left'`, [sourceTx])
  }
  /** Oldest first. */
  async crossings(only: 'all' | 'unfinished') {
    return (
      await this.db.query<CrossingRow>(
        `select run_id, seq, direction, source_tx, amount, recipient, message, attestation, delivered_tx, state, created_at from crossings ${only === 'unfinished' ? `where state <> 'arrived'` : ''} order by created_at`,
      )
    ).rows
  }

  /** The same order number always means the same order. */
  async openOrder(id: string, item: string, price: string): Promise<OrderRow> {
    await this.db.query('insert into orders (id, item, price) values ($1, $2, $3) on conflict (id) do nothing', [id, item, price])
    const order = (await this.order(id))!
    if (order.item !== item) throw new Conflict('this order number was already used for something else', 'KEY_REUSED')
    return order
  }
  async order(id: string) {
    return (
      (
        await this.db.query<OrderRow>(
          'select id, item, price, payer, payment_digest, state, tx_hash, answer, valid_until from orders where id = $1',
          [id],
        )
      ).rows[0] ?? null
    )
  }
  async ordersBeingPaid() {
    return (
      await this.db.query<OrderRow>(
        `select id, item, price, payer, payment_digest, state, tx_hash, answer, valid_until from orders where state = 'paying' order by created_at`,
      )
    ).rows
  }
  /** Takes the order's one chance to charge. False means that someone is already charging, or has. */
  async startPaying(id: string, paymentDigest: string, validUntil: number) {
    return (
      (
        await this.db.query(
          `update orders set state = 'paying', payment_digest = $2, valid_until = $3 where id = $1 and state = 'open' returning 1`,
          [id, paymentDigest, validUntil],
        )
      ).rows.length === 1
    )
  }
  async orderPaidBy(paymentDigest: string): Promise<string | null> {
    return (await this.db.query<{ id: string }>('select id from orders where payment_digest = $1', [paymentDigest])).rows[0]?.id ?? null
  }
  /** Only for a payment that is known not to have happened. */
  async stopPaying(id: string) {
    await this.db.query(`update orders set state = 'open', payment_digest = null, valid_until = null where id = $1 and state = 'paying'`, [
      id,
    ])
  }
  async finishOrder(id: string, payer: string, txHash: string, answer: object) {
    await this.db.query(`update orders set state = 'paid', payer = $2, tx_hash = $3, answer = $4 where id = $1 and state = 'paying'`, [
      id,
      payer,
      txHash,
      JSON.stringify(answer),
    ])
  }

  /** Refuses anything that is not a step up from the last promise. */
  async saveVoucher(channel: string, total: bigint, service: string, signature: string): Promise<number> {
    return this.db.transaction(async tx => {
      const last = (
        await tx.query<{ n: number; total: string }>('select n, total::text from vouchers where channel = $1 order by n desc limit 1', [
          channel,
        ])
      ).rows[0]
      if (last && total <= BigInt(last.total)) throw new Conflict('that promise is not larger than the last one')
      const n = (last?.n ?? 0) + 1
      await tx.query('insert into vouchers (channel, n, total, service, signature) values ($1, $2, $3, $4, $5)', [
        channel,
        n,
        total.toString(),
        service,
        signature,
      ])
      return n
    })
  }
  async vouchers(channel: string) {
    return (
      await this.db.query<{ n: number; total: string; service: string; signature: string }>(
        'select n, total::text, service, signature from vouchers where channel = $1 order by n',
        [channel],
      )
    ).rows
  }

  /** Tabs with promises on them that nobody has added to for this long. */
  async openTabs(idleMinutes: number) {
    return (
      await this.db.query<{ channel: string }>(
        'select channel from vouchers where channel not in (select channel from closed_tabs) group by channel having max(created_at) < now() - make_interval(mins => $1)',
        [idleMinutes],
      )
    ).rows.map(r => r.channel)
  }
  async closedTab(channel: string) {
    await this.db.query('insert into closed_tabs (channel) values ($1) on conflict do nothing', [channel])
  }
  async tabClosed(channel: string) {
    return (await this.db.query('select 1 from closed_tabs where channel = $1', [channel])).rows.length === 1
  }

  /** The memory a payment library asks for. `update` reads and writes in one piece, even with several servers. */
  shelf() {
    type Row = { value: unknown }
    const put = (db: Pick<Transaction, 'query'>, key: string, value: unknown) =>
      db.query(
        'insert into payment_memory (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, at = now()',
        [key, JSON.stringify(value)],
      )
    return {
      get: async (key: string) =>
        (await this.db.query<Row>('select value from payment_memory where key = $1', [key])).rows[0]?.value ?? null,
      put: async (key: string, value: unknown) => void (await put(this.db, key, value)),
      delete: async (key: string) => void (await this.db.query('delete from payment_memory where key = $1', [key])),
      update: <R>(
        key: string,
        change: (now: any) => { op: 'noop'; result: R } | { op: 'delete'; result: R } | { op: 'set'; value: unknown; result: R },
      ): Promise<R> =>
        this.db.transaction(async tx => {
          await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
          const to = change((await tx.query<Row>('select value from payment_memory where key = $1', [key])).rows[0]?.value ?? null)
          if (to.op === 'set') await put(tx, key, to.value)
          if (to.op === 'delete') await tx.query('delete from payment_memory where key = $1', [key])
          return to.result
        }),
    }
  }

  /** One look. After a day its details are let go, and then it is no longer `whole`: the digest is that of all of it. */
  async observation<T>(network: string, hash: string) {
    const { rows } = await this.db.query<{ body: T }>('select body from observations where network = $1 and digest = $2 limit 1', [
      network,
      hash,
    ])
    return rows[0] ? { body: rows[0].body, whole: digest('observation', rows[0].body) === hash } : null
  }
  /** By the looks since then: when each amount last got home each way, and in which hours it was stopped for one of these reasons. */
  async lately(network: string, since: Date, reasons: string[]) {
    return (
      await this.db.query<{ route: string; amount: string; home: Date | null; hours: number[] }>(
        `select l->>'route' route, l->>'amount' amount, max(observed_at) filter (where l->>'state' in ('healthy', 'degraded')) home,
           coalesce(array_agg(distinct floor(extract(epoch from observed_at) / 3600)::int) filter (where l->>'reason' = any($3)), '{}') hours
         from observations, jsonb_array_elements(body->'laps') l where network = $1 and observed_at >= $2 group by 1, 2`,
        [network, since, reasons],
      )
    ).rows
  }
  watchSummary(network: string) {
    return this.#keep('looks', `${network} in all`, async () => {
      const [looks, events, gaps] = await Promise.all([
        this.db.query<{ n: number; since: Date | null }>(
          'select count(*)::int n, min(observed_at) since from observations where network = $1',
          [network],
        ),
        this.db.query<{ n: number }>(
          'select ((select count(*) from chain_events where network = $1) + coalesce((select let_go from event_progress where network = $1), 0))::int n',
          [network],
        ),
        this.db.query<{ from: number; to: number }>(
          'select from_ledger "from", to_ledger "to" from event_gaps where network = $1 order by 1',
          [network],
        ),
      ])
      return { looks: looks.rows[0]!.n, since: looks.rows[0]!.since, events: events.rows[0]!.n, gaps: gaps.rows }
    })
  }

  /** Uses up one of the session's turns, like a lap does. The same key gives back the same experiment. */
  async createExperiment(id: string, session: string, key: string, scenario: string): Promise<{ id: string; created: boolean }> {
    return this.#commit(async tx => {
      const made = await tx.query(
        'insert into experiments (id, actor, idempotency_key, scenario) values ($1, $2, $3, $4) on conflict (actor, idempotency_key) do nothing returning id',
        [id, session, key, scenario],
      )
      if (!made.rows.length) {
        const old = (
          await tx.query<{ id: string; scenario: string }>(
            'select id, scenario from experiments where actor = $1 and idempotency_key = $2',
            [session, key],
          )
        ).rows[0]!
        if (old.scenario !== scenario) throw new Conflict('that key was already used for a different experiment', 'KEY_REUSED')
        return { id: old.id, created: false }
      }
      await takeTurn(tx, session)
      return { id, created: true }
    })
  }
  async claimExperiment() {
    return (
      (
        await this.db.query<{ id: string; scenario: string }>(
          `update experiments set state = 'running' where id = (select id from experiments where state = 'waiting' and plan is null order by created_at limit 1) and state = 'waiting' returning id, scenario`,
        )
      ).rows[0] ?? null
    )
  }
  async addMoment(id: string, moment: object) {
    await this.db.query('update experiments set timeline = timeline || $2::jsonb where id = $1', [id, JSON.stringify([moment])])
  }
  async finishExperiment(id: string, state: string, report: object, bundle: Record<string, string> | null) {
    await this.db.query('update experiments set state = $2, report = $3, bundle = $4 where id = $1', [
      id,
      state,
      JSON.stringify(report),
      bundle && JSON.stringify(bundle),
    ])
  }
  /** Experiments a stopped worker left part way. Their contracts are thrown away, so there is nothing to repair. */
  async dropInterruptedExperiments() {
    return (await this.db.query(`update experiments set state = 'could not finish' where state in ('running', 'your turn') returning id`))
      .rows.length
  }
  async experiment(id: string) {
    type Row = {
      id: string
      scenario: string
      state: string
      created_at: Date
      timeline: unknown[]
      report: unknown
      bundle: Record<string, string> | null
    }
    const columns = `id, scenario, state, created_at, timeline, report, bundle, ${packedIn('experiments')}`
    const row = (await this.db.query<Packed<Row>>(`select ${columns} from experiments where id = $1`, [id])).rows[0]
    return row ? opened<Row>(row) : null
  }
  async experimentCounts() {
    return (
      await this.db.query<{ waiting: number; today: number }>(
        `select count(*) filter (where state in ('waiting', 'running'))::int as waiting, count(*) filter (where created_at > now() - interval '1 day')::int as today from experiments where plan is null`,
      )
    ).rows[0]!
  }

  async #commit<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    const result = await this.db.transaction(work)
    await this.deliver()
    return result
  }

  async #moveRun(tx: Transaction, id: string, to: RunState, body: Record<string, unknown>) {
    const from = (await tx.query<{ state: RunState }>('select state from runs where id = $1 for update', [id])).rows[0]?.state
    if (!from || !canMoveRun(from, to)) throw new Conflict(`run cannot go from ${from} to ${to}`)
    this.forget('runs')
    await tx.query('update runs set state = $2 where id = $1', [id, to])
    await this.#emit(tx, id, 'run.state', { from, to, ...body })
  }

  async #moveStep(tx: Transaction, id: string, seq: number, to: StepState, body: Record<string, unknown>) {
    const from = (await tx.query<{ state: StepState }>('select state from steps where run_id = $1 and seq = $2 for update', [id, seq]))
      .rows[0]?.state
    if (!from || !canMoveStep(from, to)) throw new Conflict(`step cannot go from ${from} to ${to}`)
    await tx.query('update steps set state = $3 where run_id = $1 and seq = $2', [id, seq, to])
    await this.#emit(tx, id, 'step.state', { step: seq, from, to, ...body })
  }

  async #emit(tx: Transaction, id: string, kind: string, body: Record<string, unknown>) {
    const { let_go } = (await tx.query<{ let_go: number }>('select let_go from runs where id = $1 for update', [id])).rows[0]!
    const seq = (
      await tx.query<{ seq: number }>(
        'insert into events (run_id, seq, kind, body) select $1, coalesce(max(seq) + 1, $4), $2, $3 from events where run_id = $1 returning seq',
        [id, kind, JSON.stringify(body), let_go],
      )
    ).rows[0]!.seq
    await tx.query('insert into outbox (run_id, event_seq) values ($1, $2)', [id, seq])
  }
}
