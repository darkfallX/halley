import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Keypair } from '@stellar/stellar-sdk'
import type { RunRow, Store } from '@orbit/db'
import { type Kit, JOURNEYS, finishCrossings, runJourney, sealJourney } from '@orbit/journeys'
import type { loadKeys } from '@orbit/keys'
import { SCENARIOS, experiment, runPlan, sealExperiment } from '@orbit/lab'
import type { ExperimentReport, Offer, PlanTerms } from '@orbit/sdk'
import {
  type Manifest,
  FeedKeeper,
  R01_STEPS,
  abandon,
  beginRecovery,
  lapAccount,
  openAccount,
  payRent,
  publishLap,
  rebalance,
  runLap,
  sealLap,
} from '@orbit/routes'
import { type Chain, NoAnswer } from '@orbit/stellar'
import { bringAllHome } from './homecoming.ts'
import { scheduleOrbit } from './long-way.ts'
import { conduct, dollarFor } from './orbits.ts'
import { PUBLIC_LAP } from './server.ts'

/** Why a run of ours broke off, for anyone to read. What we did not expect is only named in our own log. */
export const ourFault = (error: unknown) => (error instanceof NoAnswer ? error.message : 'our worker hit a problem')

const ONE = 10_000_000n
/** The largest lap a visitor may ask for. An account that can no longer cover it is retired. */
const ACCOUNT_NEEDS = 1_000n * ONE
const ACCOUNT_FLOAT = 1_100n * ONE
const LAPS_AT_ONCE = 3
/** A plan mostly waits for a person, so several can be open together. */
const PLANS_AT_ONCE = 6
const TIME_TO_CHOOSE = 10 * 60_000
/** Trips in one lane take turns. The lanes run side by side. */
const LANES = {
  bridge: ['R05'],
  dollar: ['R02', 'R03', 'R04'],
  agent: ['R08'],
  others: JOURNEYS.map(j => j.id).filter(id => !['R02', 'R03', 'R04', 'R05', 'R08'].includes(id)),
}

type Options = {
  store: Store
  chain: Chain /** Another connection for experiments and trips, so that they do not slow the laps down. */
  labChain?: Chain
  manifest: Manifest
  keys: Awaited<ReturnType<typeof loadKeys>>
  everyMinutes: number | null /** Between Full Orbits that fly by themselves. */
  orbitMinutes: number | null
  readyTarget: number /** For the trips through real apps. */
  kit: Kit
}

/** An account that can carry a dollar. `label` is what its key was made from. */
type Ready = { label: string; account: Keypair; held: bigint }

/** Runs waiting laps, starts the public one on a schedule, and keeps the lab in working order. */
export class Engine {
  readonly #o: Options
  readonly #feeds: FeedKeeper
  readonly #ready: Ready[] = []
  readonly #laps = new Set<Promise<void>>()
  readonly #plans = new Set<Promise<void>>()
  #filling: Promise<void> | null = null
  #breaking: Promise<void> | null = null
  #orbiting: Promise<void> | null = null
  #fetching: Promise<void> | null = null
  #lapsOver = 0
  /** The last slot that has its public lap. */
  #sentOff = 0
  readonly #away = new Map<string, Promise<void>>()
  #timers: NodeJS.Timeout[] = []
  #stopping = false
  #recovered = false

  constructor(o: Options) {
    this.#o = o
    this.#feeds = new FeedKeeper(o.chain, o.manifest, [o.keys.feeder1, o.keys.feeder2])
  }

  get #trips() {
    return this.#o.labChain ?? this.#o.chain
  }

  get readyAccounts() {
    return this.#ready.length
  }

  /** How many laps have ended since the start, however they ended. The watchdog looks at this. */
  get lapsOver() {
    return this.#lapsOver
  }

  /** The guard only answers while the lab's price feeds are fresh. */
  wakeFeeds = () => this.#feeds.fresh()

  async start() {
    const { store, chain, manifest, keys, everyMinutes, orbitMinutes, kit } = this.#o
    const { finished } = await beginRecovery(store, chain, () => !this.#stopping)
    await store.deliver()
    const dropped = await store.dropInterruptedExperiments()
    if (dropped) console.log(`closed ${dropped} experiment(s) left by the last worker`)
    // Laps use new accounts, so they can begin at once. Trips share accounts, and wait until the last payment of each is settled.
    void finished
      .then(async found => {
        if (found.length) console.log(`settled ${found.length} payment(s) left by the last worker`)
        // Money between two networks is finished first, in the bridge's own lane, so that no new crossing starts meanwhile.
        this.#away.set(
          'bridge',
          finishCrossings(store, this.#trips, keys.traveller)
            .then(
              done => (done.length ? console.log(`finished ${done.length} crossing(s) left by the last worker`) : undefined),
              complain('bridge'),
            )
            .finally(() => this.#away.delete('bridge')),
        )
        this.#recovered = true
        this.#timers.push(setInterval(this.#fetch, 3_600_000))
        this.#fetch()
        this.wake()
      })
      .catch(complain('recovery'))
    const upkeep = () =>
      payRent(chain, manifest, keys.admin).then(n => n && console.log(`paid storage rent for ${n} entries`), complain('rent'))
    await upkeep()
    const collect = async () => {
      await kit.reports
        .catchUp()
        .then(done => done.forEach(o => console.log(`order ${o.order} was left half paid. It is now ${o.state}`)), complain('orders'))
      await kit.looks.closeIdle().then(n => n && console.log(`closed ${n} tab(s) that nobody was using`), complain('tabs'))
    }
    await kit.looks.open().then(collect, complain('shop'))
    this.#timers.push(setInterval(upkeep, 6 * 3_600_000), setInterval(collect, 300_000), setInterval(this.#look, 5_000))
    if (everyMinutes) {
      this.#timers.push(setInterval(() => void this.#schedule(everyMinutes).catch(complain('schedule')), 5_000))
      await this.#schedule(everyMinutes)
    }
    if (orbitMinutes) {
      const send = () => scheduleOrbit(store, orbitMinutes).then(sent => sent && this.wake())
      this.#timers.push(setInterval(() => void send().catch(complain('schedule')), 5_000))
    }
    this.wake()
  }

  /** Lets running laps finish, so nothing is left half done. An experiment is let go: everything it touches is thrown away. */
  async stop() {
    this.#stopping = true
    this.#timers.forEach(clearInterval)
    await Promise.allSettled([...this.#laps, ...this.#away.values(), this.#filling, this.#orbiting, this.#fetching])
  }

  /** Whoever adds work also calls `wake`. This finds what was left over, and tops up the accounts. */
  #look = () => {
    if (this.#stopping) return
    this.#fill()
    void this.#o.store.workWaiting().then(waiting => waiting && this.wake(), complain('worker'))
  }

  wake = () => {
    if (this.#stopping) return
    this.#fill()
    // One at a time, so that experiments never crowd out the laps.
    this.#breaking ??= this.#experiments().finally(() => (this.#breaking = null))
    if (this.#recovered) this.#orbiting ??= this.#orbits().finally(() => (this.#orbiting = null))
    // The bridge can wait minutes for the other side, so it never holds up the other trips.
    if (this.#recovered)
      for (const [lane, routes] of Object.entries(LANES))
        if (!this.#away.has(lane))
          this.#away.set(
            lane,
            this.#next(routes, run => this.#journey(run)).finally(() => this.#away.delete(lane)),
          )
    while (this.#plans.size < PLANS_AT_ONCE) {
      const plan: Promise<void> = this.#planning().finally(() => this.#plans.delete(plan))
      this.#plans.add(plan)
    }
    while (this.#laps.size < LAPS_AT_ONCE) {
      const lap: Promise<void> = this.#next(['R01'], run => this.#run(run)).finally(() => this.#laps.delete(lap))
      this.#laps.add(lap)
    }
  }

  /** One public lap per time slot. The slot is the key, so a restart cannot start a second one. */
  async #schedule(minutes: number) {
    const slot = Math.floor(Date.now() / (minutes * 60_000))
    if (slot === this.#sentOff || (await this.#o.store.held('R01'))) return
    const made = await this.#o.store.createRun(randomUUID(), {
      network: 'testnet',
      actor: PUBLIC_LAP,
      idempotencyKey: `every-${minutes}-${slot}`,
      route: 'R01',
      params: { atoms: ONE.toString() },
      steps: R01_STEPS,
    })
    this.#sentOff = slot
    if (made.created) this.wake()
  }

  async #next(routes: string[], work: (run: RunRow) => Promise<void>) {
    try {
      const claim = async () => (routes.includes('R01') && (await this.#o.store.held('R01')) ? null : this.#o.store.claimRun(routes))
      for (let run = await claim(); run; run = this.#stopping ? null : await claim()) await work(run)
    } catch (error) {
      complain('worker')(error)
    }
  }

  async #run(run: RunRow) {
    const { store, chain, manifest, keys } = this.#o
    const publicLap = run.actor === PUBLIC_LAP
    try {
      if (publicLap) await rebalance(chain, manifest, keys.admin)
      const { label, account, held } = this.#ready.pop() ?? (await this.#open())
      this.#fill()
      const report = await runLap({
        chain,
        store,
        manifest,
        feeds: this.#feeds,
        account,
        label,
        id: run.id,
        atoms: BigInt(run.params.atoms!),
      })
      const bundle = sealLap(manifest, report, await store.events(run.id), keys.evidence)
      await store.saveResult(run.id, report, bundle)
      const left = held + BigInt(report.accounting.principalDelta)
      if (report.state === 'COMPLETED' && left >= ACCOUNT_NEEDS) this.#ready.unshift({ label, account, held: left })
      // Only the public lap speaks for the route.
      if (publicLap) await publishLap(chain, manifest, report, bundle, [keys.reporter1, keys.reporter2, keys.reporter3])
    } catch (error) {
      complain(`lap ${run.id}`)(error)
      await abandon(store, run.id, ourFault(error))
    }
    this.#lapsOver++
  }

  async #journey(run: RunRow) {
    const { store, manifest, keys, kit } = this.#o
    const chain = this.#trips
    try {
      const report = await runJourney(JOURNEYS.find(j => j.id === run.route)!, {
        chain,
        store,
        manifest,
        id: run.id,
        kit,
        dollar: dollarFor(keys.sponsor, run),
      })
      await store.saveResult(run.id, report, sealJourney(report, await store.events(run.id), keys.evidence))
      if (report.problem) complain(`trip ${run.route}`)(report.problem)
    } catch (error) {
      complain(`trip ${run.id}`)(error)
      await abandon(store, run.id, ourFault(error))
    }
  }

  /** One Full Orbit at a time. One that a stopped worker left part way comes first. */
  async #orbits() {
    const { store, manifest, keys } = this.#o
    const go = async (run: RunRow) => {
      try {
        await conduct(run, { store, chain: this.#trips, manifest, keys, wake: this.wake, stopping: () => this.#stopping })
      } catch (error) {
        complain(`orbit ${run.id}`)(error)
        await abandon(store, run.id, ourFault(error))
      }
    }
    for (const { id, route } of await store.interruptedRuns()) if (route === 'R10' && !this.#stopping) await go((await store.run(id))!)
    await this.#next(['R10'], go)
  }

  async #experiments() {
    const { store } = this.#o
    try {
      for (let next = await store.claimExperiment(); next; next = this.#stopping ? null : await store.claimExperiment()) {
        const { id, scenario } = next
        await this.#inTheLab(id, scenario, lab => experiment(SCENARIOS.find(s => s.id === scenario)!, lab))
      }
    } catch (error) {
      complain('experiments')(error)
    }
  }

  async #planning() {
    const { plans } = this.#o.store
    try {
      for (let next = await plans.claim(); next; next = this.#stopping ? null : await plans.claim()) {
        const { id, plan, unattended } = next
        await this.#inTheLab(id, 'plan', lab =>
          runPlan(plan as PlanTerms, { ...lab, choose: offers => this.#decision(id, offers, unattended) }),
        )
      }
    } catch (error) {
      complain('plans')(error)
    }
  }

  /** Runs one experiment and keeps its story, its result and its signed files. */
  async #inTheLab(
    id: string,
    name: string,
    work: (lab: {
      id: string
      chain: Chain
      adminChain: Chain
      manifest: Manifest
      keys: Options['keys']
      onMoment: (m: object) => void
    }) => Promise<ExperimentReport>,
  ) {
    const { store, chain, manifest, keys } = this.#o
    // Saved one after the other, so the story keeps its order.
    let saving = Promise.resolve()
    const onMoment = (m: object) => void (saving = saving.then(() => store.addMoment(id, m)).catch(complain(`experiment ${id}`)))
    const report = await work({ id, chain: this.#trips, adminChain: chain, manifest, keys, onMoment })
    await saving
    await store.finishExperiment(id, report.state, report, sealExperiment(report, keys.evidence))
    if (report.problem) complain(`experiment ${name}`)(report.problem)
  }

  /** Waits for a person. When nobody is there, it takes the best offer that the guard allows. */
  async #decision(id: string, offers: Offer[], unattended: boolean) {
    const { plans } = this.#o.store
    await plans.offer(id, offers, !unattended)
    if (unattended) {
      const [best] = offers.filter(o => !o.code).sort((a, b) => (BigInt(b.receives) > BigInt(a.receives) ? 1 : -1))
      return { place: best!.place, atLeast: BigInt(best!.atLeast!) }
    }
    for (const until = Date.now() + TIME_TO_CHOOSE; ; ) {
      const choice = await plans.choice(id)
      if (choice) return { place: choice.place, atLeast: BigInt(choice.atLeast) }
      if ((this.#stopping || Date.now() > until) && (await plans.stopWaiting(id))) return null
      await sleep(500)
    }
  }

  /** At the start, and once an hour, because a lap can also break off while we go on. */
  #fetch = () => {
    if (this.#stopping) return
    const { store, chain, manifest, keys } = this.#o
    this.#fetching ??= bringAllHome({ store, chain, manifest, feeds: this.#feeds, keys, stopping: () => this.#stopping })
      .catch(complain('homecoming'))
      .finally(() => (this.#fetching = null))
  }

  async #open(): Promise<Ready> {
    const { chain, manifest, keys } = this.#o
    const label = randomUUID()
    const account = await openAccount(chain, manifest, keys.admin, ACCOUNT_FLOAT, lapAccount(keys.admin, label))
    return { label, account, held: ACCOUNT_FLOAT }
  }

  #fill() {
    if (this.#filling || this.#stopping || this.#ready.length >= this.#o.readyTarget) return
    this.#filling = this.#open()
      .then(ready => void this.#ready.push(ready), complain('new account'))
      .finally(() => (this.#filling = null))
  }
}

const complain = (what: string) => (error: unknown) => console.error(`${what}:`, error instanceof Error ? error.message : error)
