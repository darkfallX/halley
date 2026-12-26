import type { RunRow, Store } from '@orbit/db'
import { formatUnits } from '@orbit/domain'
import { confirm, couldTell, meaning } from '@orbit/mirror'
import { type BadLook, FINISHED, type Mirror, type Observation, type RouteWatch, type Run, type Status } from '@orbit/sdk'
import { PUBLIC_ORBIT, RECENT, newsOf, slotAt } from './long-way.ts'

export const PUBLIC_LAP = 'public-lap'
type Settings = {
  store: Store
  everyMinutes: number | null
  orbitMinutes?: number | null
  readyAccounts: () => number
  watchSeconds?: number | null
  settingUp?: () => Status['settingUp']
}

/** It looks all the way back, so it is worked out only once a minute. */
const records = new WeakMap<Settings, { at: number; record: Status['record'] }>()
async function recordOf(o: Settings) {
  if (!o.everyMinutes) return null
  const kept = records.get(o)
  if (kept && Date.now() - kept.at < 60_000) return kept.record
  const record = await o.store.record(PUBLIC_LAP, o.everyMinutes)
  if (record) records.set(o, { at: Date.now(), record })
  return record
}

function how({ state, report }: Pick<RunRow, 'state' | 'report'>): Status['laps'][number]['how'] {
  if (state === 'COMPLETED') return 'home'
  if (!FINISHED.includes(state)) return 'flying'
  return (report as Run['report'])?.stoppedAt?.fault === 'route' ? 'stopped' : 'our fault'
}

/** Is the dollar home, travelling or stopped? */
export async function statusOf(o: Settings): Promise<Status> {
  const { store } = o
  const laps = await store.latestRuns(PUBLIC_LAP, 50)
  const [newest] = laps
  // A lap that failed on our side says nothing about the route, so it changes nothing here.
  const verdict = laps.find(r => ['home', 'stopped'].includes(how(r)))
  const last = verdict ? await store.run(verdict.id) : null
  const fresh = verdict && o.everyMinutes && Date.now() - verdict.created_at.getTime() < 2 * o.everyMinutes * 60_000
  const travelling = !!newest && !FINISHED.includes(newest.state)
  // Once stopped, it stays stopped until a lap gets home. A new attempt is not good news yet.
  const dollar = fresh && verdict.state !== 'COMPLETED' ? 'stopped' : travelling ? 'travelling' : fresh ? 'home' : 'unknown'
  return {
    network: 'testnet',
    dollar,
    travelling,
    onHold: await store.held('R01'),
    lastLap: last && view(last, last.steps),
    lastHome: laps.find(r => r.state === 'COMPLETED')?.created_at.toISOString() ?? null,
    laps: laps.map(r => ({ id: r.id, state: r.state, how: how(r), at: r.created_at.toISOString() })),
    everyMinutes: o.everyMinutes,
    record: await recordOf(o),
    orbits: {
      everyMinutes: o.orbitMinutes ?? null,
      next: o.orbitMinutes ? new Date(slotAt(Date.now(), o.orbitMinutes).next).toISOString() : null,
      latest: (await store.latestRuns(PUBLIC_ORBIT, RECENT)).map(newsOf),
    },
    waiting: await store.runsWaiting(['R01']),
    readyAccounts: o.readyAccounts(),
    settingUp: o.settingUp?.() ?? null,
  }
}

const key = (l: { route: string; amount: string }) => `${l.route}/${l.amount}`

/** The newest "no" about one way, and the one that began it. Newest look first. */
function noes(way: string, seen: { digest: string; body: Observation }[]): RouteWatch['bad'] {
  let [first, last]: [BadLook | null, BadLook | null] = [null, null]
  for (const { digest, body } of seen) {
    const lap = body.laps.find(l => key(l) === way)
    const means = lap ? meaning(lap.state) : 'unknown'
    if (last && means === 'good') break
    if (!lap || means !== 'bad') continue
    first = { at: body.at, observation: digest, stoppedAt: lap.stoppedAt, reason: lap.reason, why: lap.why }
    last ??= first
  }
  return first && last && { first, last }
}

/** What would happen to a real dollar right now, by what the watcher last saw. */
export async function mirrorOf(o: Settings): Promise<Mirror> {
  const { store } = o
  // Enough looks to see a change through. Older ones cannot affect the answer.
  const seen = await store.observations<Observation>('mainnet', 10)
  const { looks, since, events, gaps } = await store.watchSummary('mainnet')
  const newest = seen[0]
  const fresh = !!newest && !!o.watchSeconds && Date.now() - newest.observed_at.getTime() < Math.max(3 * o.watchSeconds, 60) * 1_000
  // A look that told us nothing is as good as none. After three of those we are blind, however new they are.
  const current = fresh && seen.slice(0, 3).some(s => couldTell(s.body))
  // A look that saw nothing has no laps, so the list of routes comes from the last look that did.
  const known = seen.find(s => s.body.laps.length)?.body.laps ?? []
  return {
    latest: newest?.body ?? null,
    digest: newest?.digest ?? null,
    current,
    lastSight: seen.find(s => couldTell(s.body))?.observed_at.toISOString() ?? null,
    routes: known.map(lap => {
      const states = seen.toReversed().map(s => s.body.laps.find(l => key(l) === key(lap))?.state ?? 'unknown')
      const confirmed = current ? confirm(states) : 'unknown'
      return {
        route: lap.route,
        name: lap.name,
        amount: lap.amount,
        now: current ? states.at(-1)! : 'stale',
        confirmed,
        bad: confirmed === 'bad' ? noes(key(lap), seen) : null,
      }
    }),
    looks,
    since: since?.toISOString() ?? null,
    events: { saved: events, lastLedger: await store.nextLedger('mainnet'), gaps },
  }
}

export function view(run: RunRow, steps: Run['steps']): Run {
  return {
    id: run.id,
    route: run.route,
    state: run.state,
    cancelled: run.cancelled,
    amount: formatUnits(BigInt(run.params.atoms ?? '0'), 7),
    public: run.actor === PUBLIC_LAP || run.actor === PUBLIC_ORBIT,
    createdAt: run.created_at.toISOString(),
    steps,
    report: run.route === 'R01' ? (run.report as Run['report']) : null,
    journey: run.route === 'R01' || run.route === 'R10' ? null : (run.report as Run['journey']),
    orbit: run.route === 'R10' ? (run.report as Run['orbit']) : null,
  }
}
