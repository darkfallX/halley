const sent = (steps: string, outcomes: string) =>
  `exists (select from attempts a join steps s using (run_id, seq) where a.run_id = r.id and s.name in (${steps}) and a.outcome in (${outcomes}))`

/**
 * Whether the dollar of lap `r` may still be away. What was sent and what landed decides, because a report can be signed before the last
 * payment lands. Only laps that saved whose account it is, because nobody can sign for the others.
 * A dollar that cannot come home is given up a day after we last learned something about it, but never while a payment may still land.
 */
export const AWAY = `(r.route = 'R01'
  and (r.state = 'RECOVERY_REQUIRED' or r.state in ('PARTIAL', 'FAILED') and (
    r.report->'accounting'->>'leftOver' <> '0'
    or ${sent(`'out'`, `'pending', 'success'`)} and not ${sent(`'home', 'home late'`, `'success'`)}))
  and exists (select from events where run_id = r.id and body ? 'label')
  and not exists (select from events where run_id = r.id and kind = 'lap.home')
  and (exists (select from attempts where run_id = r.id and outcome = 'pending')
    or (select max(created_at) from events where run_id = r.id) > now() - interval '1 day'))`
