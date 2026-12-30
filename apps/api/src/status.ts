import type { RunRow, Store } from '@orbit/db'
import { formatUnits } from '@orbit/domain'
import { confirm, couldTell, ledgersOf, meaning, pegOf } from '@orbit/mirror'
import {
  type BadLook,
  FINISHED,
  type Mirror,
  type Observation,
  type Run,
  type Status,
  type StopReason,
  type Verdict,
  type Watched,
} from '@orbit/sdk'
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

const DAY = 86_400_000
const key = (l: { route: string; amount: string }) => `${l.route}/${l.amount}`
/** Newest first. A stretch without looks is `null`, three times: it is like three looks that told us nothing. */
type Seen = readonly ({ digest: string; body: Observation } | null)[]

/** The steady answer about one thing. While it is bad: the newest look that said no, and the one that began it. */
function steady(seen: Seen, of: (look: Observation) => Verdict | undefined): Watched {
  const states = seen.map(s => (s && of(s.body))?.state ?? 'unknown')
  const confirmed = confirm(states.toReversed())
  let [first, last]: [BadLook | null, BadLook | null] = [null, null]
  for (const [i, s] of confirmed === 'bad' ? seen.entries() : []) {
    if (last && (!s || meaning(states[i]!) === 'good')) break
    if (!s || meaning(states[i]!) !== 'bad') continue
    const { stoppedAt, reason, why } = of(s.body)!
    first = { at: s.body.at, observation: s.digest, stoppedAt, reason, why }
    last ??= first
  }
  return { now: states[0]!, confirmed, bad: first && last && { first, last } }
}

const ABOUT_SIZE: StopReason[] = ['below_floor', 'no_depth', 'too_large', 'whole_trip']
const HOUR = 3_600_000
/** We may have been off for a few of the 24 hours. With less than this, we cannot say what a whole day was like. */
const MOST_OF_A_DAY = 20

/** When each amount last got home each way, and the hours in which it was too much. The server and its alerts share it, so they say the same. */
const memory = new WeakMap<Store, { newest: string | undefined; ways: Map<string, { home: number; hours: Set<number> }> }>()
async function lately(store: Store, newest: readonly NonNullable<Seen[number]>[]) {
  let known = memory.get(store)
  // A day of looks is much to read, so it is only kept up. It is read again when we missed looks in between.
  if (!known || !newest.some(s => s.digest === known!.newest)) {
    const day = await store.lately('mainnet', new Date(Date.now() - DAY), ABOUT_SIZE)
    known = { newest: undefined, ways: new Map(day.map(w => [key(w), { home: w.home?.getTime() ?? 0, hours: new Set(w.hours) }])) }
  }
  for (const { body } of newest)
    for (const lap of body.laps) {
      const way = known.ways.get(key(lap)) ?? { home: 0, hours: new Set() }
      if (meaning(lap.state) === 'good') way.home = Math.max(way.home, Date.parse(body.at))
      if (lap.reason && ABOUT_SIZE.includes(lap.reason)) way.hours.add(Math.floor(Date.parse(body.at) / HOUR))
      known.ways.set(key(lap), way)
    }
  const dayAgo = Math.floor(Date.now() / HOUR) - 24
  for (const { hours } of known.ways.values()) for (const h of hours) if (h <= dayAgo) hours.delete(h)
  known.newest = newest[0]?.digest
  memory.set(store, known)
  return known.ways
}
/** Is a way too small for this much? True when that was so for a whole day while less gets home, and null when we cannot say if it is new. */
function limitOf({ bad }: Watched, less: Watched['confirmed'][], day?: { home: number; hours: Set<number> }) {
  if (!bad?.last.reason || !ABOUT_SIZE.includes(bad.last.reason)) return false
  // It used to take this much, or it takes nothing at all any more. Both are news.
  if ((day?.home ?? 0) >= Date.now() - DAY || less.every(c => c === 'bad')) return false
  return (less.includes('good') && (day?.hours.size ?? 0) >= MOST_OF_A_DAY) || null
}

/** What would happen to a real dollar right now, by what the watcher last saw. */
export async function mirrorOf(o: Settings): Promise<Mirror> {
  const { store } = o
  // Enough looks to see a change through. Older ones cannot affect the answer.
  const newest = await store.observations<Observation>('mainnet', 10)
  const { looks, since, events, gaps } = await store.watchSummary('mainnet')
  const latest = newest[0]
  const late = Math.max(3 * (o.watchSeconds ?? 0), 60) * 1_000
  const fresh = !!latest && !!o.watchSeconds && Date.now() - latest.observed_at.getTime() < late
  // A look that told us nothing is as good as none. After three of those we are blind, however new they are.
  const current = fresh && newest.slice(0, 3).some(s => couldTell(s.body))
  const seen: Seen = newest.flatMap((s, i) => {
    const before = newest[i + 1]
    return before && s.observed_at.getTime() - before.observed_at.getTime() > late ? [s, null, null, null] : [s]
  })
  const about = (of: Parameters<typeof steady>[1]): Watched =>
    current ? steady(seen, of) : { now: 'stale', confirmed: 'unknown', bad: null }
  const day = await lately(store, newest)
  // A look that saw nothing has no laps, so the list of routes comes from the last look that did.
  const ways = (newest.find(s => s.body.laps.length)?.body.laps ?? []).map(lap => ({
    route: lap.route,
    name: lap.name,
    amount: lap.amount,
    ...about(look => look.laps.find(l => key(l) === key(lap))),
  }))
  return {
    latest: latest?.body ?? null,
    digest: latest?.digest ?? null,
    current,
    lastSight: newest.find(s => couldTell(s.body))?.observed_at.toISOString() ?? null,
    routes: ways.map(way => {
      const less = ways.filter(w => w.route === way.route && BigInt(w.amount) < BigInt(way.amount)).map(w => w.confirmed)
      const lastDay = day.get(key(way))
      return { ...way, limit: limitOf(way, less, lastDay), hoursTooMuch: lastDay?.hours.size ?? 0 }
    }),
    dollar: about(pegOf),
    stellar: about(ledgersOf),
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
