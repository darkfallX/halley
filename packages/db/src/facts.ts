import type { RunState } from '@orbit/domain'

export const OUR_WORKER = 'our worker stopped during this lap'
/** `refused` is a transaction that a trip sent to be turned down, and that was. */
export type Outcome = 'pending' | 'success' | 'refused' | 'failed' | 'expired'

/** What the statistics need to know about a run, whether or not its details are still there. */
export type Facts = {
  /** Seconds from being asked for to its last event. */
  seconds: number | null
  /** The same, without the wait before it set off. */
  trip: number | null
  fault: string | null
  why: string | null
  /** In units of 0.0000001 XLM, and of 0.0000001 test dollars. */
  fees: string | null
  delta: string | null
  /** When it was closed because our worker had stopped. */
  dropped: string | null
  /** Every transaction: when it was sent, how many seconds it took to settle, and how it ended. One that somebody else sent has no ending here. */
  sent: [at: number, seconds: number | null, outcome: Outcome | null][]
}
export type RunFacts = { id: string; actor: string; route: string; state: RunState; created_at: Date; facts: Facts }

/** For a packed run `r` they were saved when it was packed. For any other they are worked out here, so both mean the same. */
export const FACTS = `coalesce(r.facts, (
  select jsonb_build_object(
    'seconds', extract(epoch from max(e.created_at) - min(e.created_at)),
    'trip', extract(epoch from max(e.created_at) - min(e.created_at) filter (where e.seq > 0)),
    'fault', r.report->'stoppedAt'->>'fault',
    'why', coalesce(r.report->'stoppedAt'->>'reason', (array_agg(e.body->>'reason' order by e.seq desc) filter (where e.body ? 'reason'))[1]),
    'fees', r.report->'accounting'->>'networkFees',
    'delta', r.report->'accounting'->>'principalDelta',
    'dropped', to_char(min(e.created_at) filter (where e.body->>'reason' = '${OUR_WORKER}') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'sent', (
      select coalesce(jsonb_agg(jsonb_build_array(
        extract(epoch from sent.created_at),
        extract(epoch from done.created_at - sent.created_at),
        case when a.outcome = 'failed' and jsonb_path_exists(r.report,
          '$.steps[*] ? (@.result == "refused, as it should be" && @.tx.hash == $hash)', jsonb_build_object('hash', a.tx_hash))
        then 'refused' else a.outcome end
      ) order by sent.seq), '[]')
      from events sent
      left join events done on done.run_id = r.id and done.kind = 'step.state' and done.body->>'to' in ('CONFIRMED', 'REJECTED_ONCHAIN')
        and done.body->>'step' = sent.body->>'step' and done.body->>'hash' = sent.body->>'hash'
      left join attempts a on a.network = r.network and a.tx_hash = sent.body->>'hash'
      where sent.run_id = r.id and sent.kind = 'step.state' and sent.body->>'to' = 'SUBMITTED'
    )
  ) from events e where e.run_id = r.id
))`
