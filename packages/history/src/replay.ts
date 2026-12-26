import { digest } from '@orbit/domain'
import type { KindReplay } from '@orbit/sdk'
import { seal } from './datasets.ts'
import type { Dataset, Fact, Sealed } from './facts.ts'
import { kindOf } from './kind.ts'
import { FEED_AGE, type Rule, TRADE_AGE, type Verdict, type World, bookTrade, emptyWorld, forget, learn, rulesFor } from './rules.ts'

/**
 * Plays a record back on its own clock. A fact is only learned once its ledger had closed and the news had had
 * `delay` seconds to arrive, so nothing can be known early. Going backwards starts again from nothing.
 */
export class Playback {
  readonly #data: Dataset
  readonly #events: { at: number; fact: Fact | null }[]
  readonly #delay: number
  #next = 0
  world: World
  constructor(data: Dataset, delay = 0) {
    this.#data = data
    this.#events = eventsOf(data)
    this.#delay = delay
    this.world = this.#fresh()
  }
  #fresh() {
    const world = emptyWorld(startOf(this.#data))
    for (const fact of this.#data.opening) learn(world, fact)
    this.#next = 0
    return world
  }
  get ended() {
    return this.#next >= this.#events.length
  }
  seek(time: number): World {
    if (time < this.world.now) this.world = this.#fresh()
    for (let e; (e = this.#events[this.#next]) && e.at + this.#delay <= time; this.#next++) {
      if (e.fact) learn(this.world, e.fact)
      else forget(this.world)
    }
    this.world.now = time
    return this.world
  }
  /** Moves to the next moment at which something was learned or could no longer be relied on. */
  step(): World | null {
    const event = this.#events[this.#next]
    return event ? this.seek(event.at + this.#delay) : null
  }
  /** The same steps, spaced out as they really were, or faster. Stop reading to pause. */
  async *play(speed: number, wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms))) {
    for (let before = this.world.now, world: World | null; (world = this.step()); before = world.now) {
      await wait(((world.now - before) * 1_000) / speed)
      yield world
    }
  }
}
/** The facts in order, and the moments after which we do not hold the next ledger, so a pool may have changed unseen. */
function eventsOf({ facts, ledgers }: Dataset): { at: number; fact: Fact | null }[] {
  const known = facts.map(fact => ({ at: fact.at, fact }))
  if (!facts.some(f => f.kind === 'pool' || f.kind === 'stable')) return known
  const lost = ledgers.flatMap(([n, closed], i) => (ledgers[i + 1] && ledgers[i + 1]![0] !== n + 1 ? [{ at: closed + 1, fact: null }] : []))
  return [...known, ...lost].sort((a, b) => a.at - b.at)
}
export const startOf = (d: Dataset) => d.ledgers[0]![1]
export const endOf = (d: Dataset) => d.ledgers.at(-1)![1]

/** A stretch of time during which a rule said the same thing. */
export type Stretch = { from: number; to: number } & Verdict

/** What a rule would have said at every second. It can only change when a fact arrives or gets too old. */
export async function judgeAll(data: Dataset, rule: Rule, delay: number): Promise<Stretch[]> {
  const end = endOf(data) + delay + 1
  const moments = new Set([startOf(data)])
  for (const { at, fact: f } of eventsOf(data)) {
    moments.add(at + delay)
    if (!f) continue
    if (f.kind === 'feed') moments.add(f.at + FEED_AGE + 1)
    if (f.kind === 'trade') moments.add(f.at + TRADE_AGE + 1)
  }
  const player = new Playback(data, delay)
  const out: Stretch[] = []
  for (const at of [...moments].filter(m => m < end).sort((a, b) => a - b)) {
    const verdict = await rule.judge(player.seek(at))
    const last = out.at(-1)
    if (last) last.to = at
    if (last?.state === verdict.state) continue
    out.push({ from: at, to: at, ...verdict })
  }
  if (out.length) out.at(-1)!.to = end
  return out
}

export type RuleResult = {
  id: string
  name: string
  origin: Rule['origin']
  stretches: Stretch[]
  /** The first alarm a monitor that never looks away would have raised. */
  firstAlarm: { at: number; why: string; beforeFirstLoss: number | null } | null
  /** What the rule said just before each loss. */
  atLosses: { refused: number; allowed: number; unsure: number }
  /** Money that left after the first alarm, and all of it. Base units. */
  lost: { usdcAfterAlarm: string; usdc: string; xlmAfterAlarm: string; xlm: string }
  /** For a monitor that only looks now and then: out of every possible starting second, how many caught it. */
  looking: { every: number; starts: number; beforeFirstLoss: number; ever: number; typicalDelay: number | null }[]
}
export type Replay = {
  dataset: string
  record: string
  from: number
  to: number
  delay: number
  losses: number
  firstLoss: number | null
  rules: RuleResult[]
  /** Only when a whole kind of pools was hit. */
  kind?: KindReplay
  digest: string
}

export const LOOKS = [5, 60, 300, 3_600]

export async function replay({ data, digest: record }: Sealed, o: { delay?: number; looks?: number[] } = {}): Promise<Replay> {
  const delay = o.delay ?? 5
  const firstLoss = data.losses[0]?.at ?? null
  const rules = await Promise.all(
    rulesFor(data).map(async (rule): Promise<RuleResult> => {
      const stretches = await judgeAll(data, rule, delay)
      const alarms = stretches.filter(s => s.state === 'alarm')
      const first = alarms[0] ?? null
      // A contract decides using what was true before its own ledger, with no news to wait for. Where a watch had to warn
      // the owner of many pools, the news comes late here too.
      const said: Verdict['state'][] = []
      const player = new Playback(data, data.losses[0]?.emptied ? delay : 0)
      for (const l of data.losses) {
        const world = player.seek(l.at - 1)
        said.push((await rule.judge(l.before ? { ...world, pool: l.before } : world, l.emptied?.pool)).state)
      }
      const sum = (key: 'usdc' | 'xlm', from: number) =>
        data.losses.reduce((n, l) => (l.at >= from ? n + BigInt(l[key]) : n), 0n).toString()
      return {
        id: rule.id,
        name: rule.name,
        origin: rule.origin,
        stretches,
        firstAlarm: first && { at: first.from, why: first.why, beforeFirstLoss: firstLoss === null ? null : firstLoss - first.from },
        atLosses: {
          refused: said.filter(s => s === 'alarm').length,
          allowed: said.filter(s => s === 'ok').length,
          unsure: said.filter(s => s === 'cannot tell').length,
        },
        lost: {
          usdcAfterAlarm: sum('usdc', first?.from ?? Infinity),
          usdc: sum('usdc', 0),
          xlmAfterAlarm: sum('xlm', first?.from ?? Infinity),
          xlm: sum('xlm', 0),
        },
        looking: (o.looks ?? LOOKS).map(every => look(alarms, every, startOf(data), firstLoss)),
      }
    }),
  )
  const kind = await kindOf(data, delay)
  const result = {
    dataset: data.name,
    record,
    from: startOf(data),
    to: endOf(data),
    delay,
    losses: data.losses.length,
    firstLoss,
    rules,
    ...(kind && { kind }),
  }
  return { ...result, digest: digest('replay', result) }
}

function look(alarms: Stretch[], every: number, start: number, firstLoss: number | null) {
  const delays: number[] = []
  let before = 0
  for (let offset = 0; offset < every; offset++) {
    let caught: number | null = null
    for (const a of alarms) {
      const at = start + offset + Math.max(0, Math.ceil((a.from - start - offset) / every)) * every
      if (at >= a.from && at < a.to) {
        caught = at
        break
      }
    }
    if (caught === null) continue
    delays.push(caught - alarms[0]!.from)
    if (firstLoss !== null && caught < firstLoss) before++
  }
  delays.sort((a, b) => a - b)
  return { every, starts: every, beforeFirstLoss: before, ever: delays.length, typicalDelay: delays[Math.floor(delays.length / 2)] ?? null }
}

/** The February trade of 0.000008 USTRY that happened to correct the market's last price before the feed repeated the false one. */
export const TINY_TRADE = 61_340_269

/** The same record with the trades of one ledger left out. It keeps the fingerprint of the real one, so it can never pass for it. */
export function withoutTrades({ data, digest: parent }: Sealed, ledger: number): Sealed & { parent: string; changed: string } {
  const changed = `What if the trades in ledger ${ledger} had not happened?`
  const facts = data.facts.filter(f => !(f.kind === 'trade' && f.ledger === ledger))
  return {
    ...seal({
      ...data,
      title: `${changed} ${data.title}`,
      facts,
      notes: [`This is not what happened. Changed from record ${parent}.`, ...data.notes],
    }),
    parent,
    changed,
  }
}

/** One dollar with no protection: buys the coin at this second at whatever price is on offer, then sells it as soon as somebody will take it. */
export function carelessDollar(data: Dataset, at: number, amount = 10_000_000n, patience = 900) {
  const player = new Playback(data)
  let coins: bigint
  try {
    coins = bookTrade(player.seek(at), amount, false)
  } catch {
    return null
  }
  for (let now = at; now <= Math.min(at + patience, endOf(data)); now++) {
    try {
      return { bought: `${coins}`, home: `${bookTrade(player.seek(now), coins, true)}`, waited: now - at }
    } catch {
      // Nobody is buying yet.
    }
  }
  return { bought: `${coins}`, home: null, waited: patience }
}
