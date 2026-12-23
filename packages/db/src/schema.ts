/** Applied in order, once each. Never edit a published entry: add a new one. */
export const MIGRATIONS = [
  `
  create table runs (
    id text primary key,
    network text not null,
    actor text not null,
    idempotency_key text not null,
    request_digest text not null,
    route text not null,
    state text not null,
    plan jsonb,
    created_at timestamptz not null default now(),
    unique (network, actor, idempotency_key)
  );
  create table steps (
    run_id text not null references runs(id),
    seq int not null,
    name text not null,
    state text not null default 'PENDING',
    primary key (run_id, seq)
  );
  -- Written before broadcast, so a crash can always be reconciled by hash.
  create table attempts (
    network text not null,
    tx_hash text not null,
    run_id text not null,
    seq int not null,
    source_account text not null,
    generation int not null,
    valid_until bigint not null,
    outcome text not null default 'pending' check (outcome in ('pending', 'success', 'failed', 'expired')),
    ledger bigint,
    primary key (network, tx_hash),
    foreign key (run_id, seq) references steps(run_id, seq)
  );
  -- At most one live transaction per step. This is the database's own double-spend guard.
  create unique index one_open_attempt on attempts (run_id, seq) where outcome in ('pending', 'success');
  create table events (
    run_id text not null references runs(id),
    seq int not null,
    kind text not null,
    body jsonb not null,
    created_at timestamptz not null default now(),
    primary key (run_id, seq)
  );
  create table outbox (
    id bigint generated always as identity primary key,
    run_id text not null,
    event_seq int not null,
    delivered_at timestamptz,
    unique (run_id, event_seq),
    foreign key (run_id, event_seq) references events(run_id, seq)
  );
  create table leases (
    name text primary key,
    holder text not null,
    generation int not null,
    expires_at timestamptz not null
  );
  `,
  `
  create table sessions (
    id text primary key,
    token_hash text not null unique,
    runs_left int not null check (runs_left >= 0),
    expires_at timestamptz not null
  );
  alter table runs
    add column params jsonb not null default '{}',
    add column report jsonb,
    add column bundle jsonb;
  create index runs_by_state on runs (state, created_at);
  create index outbox_waiting on outbox (id) where delivered_at is null;
  `,
  `
  -- What the read-only watcher saw on the real network. Rows are only ever added.
  create table observations (
    id bigint generated always as identity primary key,
    network text not null,
    observed_at timestamptz not null,
    digest text not null,
    body jsonb not null
  );
  create index observations_by_time on observations (network, observed_at desc);
  create table chain_events (
    network text not null,
    id text not null,
    ledger bigint not null,
    at timestamptz not null,
    contract text not null,
    tx_hash text not null,
    topic jsonb not null,
    value text not null,
    primary key (network, id)
  );
  create index chain_events_by_ledger on chain_events (network, contract, ledger);
  create table event_progress (network text primary key, next_ledger bigint not null);
  create table event_gaps (
    network text not null,
    from_ledger bigint not null,
    to_ledger bigint not null,
    primary key (network, from_ledger)
  );
  `,
  `
  -- Answers to "how much can safely go this way?", kept so that each one can be looked up again.
  create table capacity_reports (
    id text primary key,
    question text not null,
    created_at timestamptz not null default now(),
    digest text not null,
    body jsonb not null
  );
  create index capacity_by_question on capacity_reports (question, created_at desc);
  `,
  `
  -- Faults made on purpose. Each one is run once, by one worker, on contracts made for it alone.
  create table experiments (
    id uuid primary key,
    actor text not null,
    idempotency_key text not null,
    scenario text not null,
    state text not null default 'waiting',
    created_at timestamptz not null default now(),
    timeline jsonb not null default '[]',
    report jsonb,
    bundle jsonb,
    unique (actor, idempotency_key)
  );
  create index experiments_by_time on experiments (created_at desc);
  `,
]
