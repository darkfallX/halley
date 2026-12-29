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
  `
  -- Money between two networks. Once it has left one side it must never be sent again, only delivered.
  create table crossings (
    run_id text not null references runs(id),
    seq int not null,
    direction text not null,
    source_tx text not null unique,
    amount text not null,
    recipient text not null,
    message text,
    attestation text,
    delivered_tx text,
    state text not null default 'left' check (state in ('left', 'approved', 'arrived')),
    created_at timestamptz not null default now(),
    primary key (run_id, seq)
  );
  -- Things bought from us. The order number is the buyer's, so asking twice can never charge twice.
  create table orders (
    id text primary key,
    item text not null,
    price text not null,
    payer text,
    payment_digest text unique,
    state text not null default 'open' check (state in ('open', 'paying', 'paid')),
    tx_hash text unique,
    answer jsonb,
    created_at timestamptz not null default now()
  );
  -- The newest promise a payment channel holds. Each one is for the total so far, so it may only grow.
  create table vouchers (
    channel text not null,
    n int not null,
    total bigint not null check (total > 0),
    service text not null,
    signature text not null,
    created_at timestamptz not null default now(),
    primary key (channel, n),
    unique (channel, total)
  );
  `,
  `
  alter table orders add column valid_until int;
  -- What the payment library has already seen. Losing this would let one payment be used twice.
  create table payment_memory (
    key text primary key,
    value jsonb not null,
    at timestamptz not null default now()
  );
  create table closed_tabs (
    channel text primary key,
    at timestamptz not null default now()
  );
  `,
  `
  -- One run can be made of others. Each part keeps its own receipt.
  alter table runs add column parent_id text references runs(id);
  alter table runs add column cancelled boolean not null default false;
  create index runs_by_parent on runs (parent_id) where parent_id is not null;
  -- A plan of someone's own is an experiment that stops half way and waits for them to choose.
  alter table experiments add column parent_id text references runs(id);
  alter table experiments add column plan jsonb;
  alter table experiments add column offers jsonb not null default '[]';
  alter table experiments add column offer_digest text;
  alter table experiments add column approval jsonb;
  alter table experiments add column go boolean not null default false;
  -- Set when nobody is there to choose. The best allowed offer is then taken.
  alter table experiments add column unattended boolean not null default false;
  `,
  `
  create table alerts (
    id uuid primary key,
    key text not null,
    network text not null,
    place text not null,
    size text,
    severity text not null,
    title text not null,
    detail jsonb not null,
    opened_at timestamptz not null default now(),
    last_seen timestamptz not null default now(),
    closed_at timestamptz
  );
  -- One problem has one open alert.
  create unique index open_alerts on alerts (key) where closed_at is null;
  create index alerts_by_time on alerts (opened_at desc);
  create table subscriptions (
    id uuid primary key,
    token_hash text not null,
    url text not null,
    network text,
    active boolean not null default true,
    created_at timestamptz not null default now()
  );
  create table seen_alerts (
    subscription_id uuid not null references subscriptions(id),
    alert_id uuid not null references alerts(id),
    primary key (subscription_id, alert_id)
  );
  create table deliveries (
    id uuid primary key,
    subscription_id uuid not null references subscriptions(id),
    alert_id uuid not null references alerts(id),
    kind text not null,
    n int not null,
    body jsonb not null,
    attempts int not null default 0,
    next_at timestamptz not null default now(),
    state text not null default 'waiting' check (state in ('waiting', 'sent', 'given up')),
    last_error text,
    created_at timestamptz not null default now(),
    unique (subscription_id, alert_id, kind, n)
  );
  create index deliveries_due on deliveries (next_at) where state = 'waiting';
  `,
  `
  -- Set when money does not add up. Only a person takes it away.
  create table holds (
    route text primary key,
    run_id text not null,
    why text not null,
    since timestamptz not null default now()
  );
  `,
  `
  -- Old events are let go, so that a small disk never fills up. How many there were is kept.
  alter table event_progress add column let_go bigint not null default 0;
  `,
  `
  -- The report and the receipt of an old run, packed together. The two columns they came from are then empty.
  alter table runs add column packed bytea;
  `,
  `
  -- What the statistics need from a packed run, and how many of its first events only its receipt still has.
  alter table runs add column facts jsonb;
  alter table runs add column let_go int not null default 0;
  create index runs_by_actor on runs (actor, created_at);
  `,
  `
  -- Old runs and trials are packed like the first one of their kind, so that each takes only a little room.
  alter table runs add column packed_like text references runs(id);
  alter table experiments add column packed bytea;
  alter table experiments add column packed_like uuid references experiments(id);
  create index runs_first on runs (route) where packed is not null and packed_like is null;
  create index experiments_first on experiments (scenario) where packed is not null and packed_like is null;
  `,
  `
  -- What is not packed yet, so that finding the next one takes as long after a year as on the first day.
  create index runs_whole on runs (created_at) where bundle is not null;
  create index experiments_whole on experiments (created_at) where bundle is not null;
  create index attempts_by_run on attempts (run_id);
  `,
  `
  -- One private copy of the route each, and what happened when somebody broke it in secret.
  create table rounds (
    id uuid primary key,
    made_at timestamptz not null default now(),
    taken_at timestamptz,
    ours boolean not null default false,
    copy jsonb not null,
    kit jsonb,
    round jsonb,
    mark text,
    seconds real
  );
  create index rounds_ready on rounds (made_at) where taken_at is null;
  create index rounds_taken on rounds (taken_at) where taken_at is not null;
  `,
  `
  -- Receipts that the notary contract on Stellar has stamped. The hash is saved before the transaction is sent.
  create table stamps (
    run_id text primary key references runs(id),
    receipt text not null,
    tx text,
    valid_until bigint,
    ledger int
  );
  `,
  `
  -- Our prices, as they are written on Stellar's test network before a swap happens. The hash is saved before we count on it.
  create table price_notes (
    at timestamptz primary key,
    note text not null,
    tx text,
    ledger int,
    closed_at timestamptz
  );
  create index price_notes_written on price_notes (closed_at) where closed_at is not null;
  -- Every real swap that was marked: what our price said before it, and what it turned out to have lost. Never changed afterwards.
  create table marks (
    tx text primary key,
    at timestamptz not null,
    said_bps int,
    loss_bps int not null,
    lost bigint not null,
    was_lost boolean not null,
    price_tx text,
    swap jsonb not null
  );
  create index marks_by_time on marks (at desc);
  `,
  `
  -- Since 29 December 2026 every price carries what Stellar's own exchange paid. A mark says whether its price had that.
  alter table price_notes add column stellar text;
  alter table marks add column with_stellar boolean not null default false;
  `,
]
