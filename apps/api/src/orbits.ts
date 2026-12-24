import { createHmac, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { Keypair } from '@stellar/stellar-sdk'
import type { Part, RunRow, Store } from '@orbit/db'
import { LEGS, buildReport, isOver, leftBy, next, sealOrbit } from '@orbit/full-orbit'
import { load } from '@orbit/history'
import { type Dollar, JOURNEYS, stepsOf } from '@orbit/journeys'
import type { loadKeys } from '@orbit/keys'
import { fromMoment, testCase } from '@orbit/lab'
import { type Manifest, R01_STEPS } from '@orbit/routes'
import type { Health, LegInfo, PlanTerms } from '@orbit/sdk'
import { type Chain, symbol } from '@orbit/stellar'

const ONE = '10000000'
/** On a cold start the first public lap has to get home first. */
const WAIT_FOR_NEWS = 4 * 60_000
/** A receipt is saved just after its run ends. If none comes in this time, there will not be one. */
const WAIT_FOR_RECEIPT = 15_000
/** Every leg gives up by itself long before this. */
const TOO_LONG = 45 * 60_000

type Options = {
  store: Store
  chain: Chain
  manifest: Manifest
  keys: Pick<Awaited<ReturnType<typeof loadKeys>>, 'sponsor' | 'evidence'>
  wake: () => void
  stopping: () => boolean
  pause?: number
  waitForNews?: number
  waitForReceipt?: number
}

/** The account that holds an orbit's dollar. It is worked out from the orbit, so a restarted worker can still open it. */
export const dollarAccount = (sponsor: Keypair, orbit: string) =>
  Keypair.fromRawEd25519Seed(createHmac('sha256', sponsor.rawSecretKey()).update(`the dollar of ${orbit}`).digest())
/** The dollar for one trip of an orbit. Any other trip buys its own. */
export const dollarFor = (sponsor: Keypair, run: RunRow): Dollar | null =>
  run.parent_id && run.params.dollar !== undefined
    ? { account: dollarAccount(sponsor, run.parent_id), atoms: BigInt(run.params.dollar) }
    : null

/** Other contracts read the same record before they trade. So do we. */
export async function readHealth(chain: Chain, manifest: Manifest): Promise<Health> {
  type Lap = { health: number; measured_ledger: number; expires_ledger: number; digest: Uint8Array }
  const [found, readAtLedger] = await Promise.all([
    chain.read(manifest.registry, 'latest', symbol('OUT')) as Promise<Lap | null | undefined>,
    chain.ledger(),
  ])
  if (!found)
    return {
      good: false,
      why: 'no public lap has been reported on Stellar yet',
      measuredLedger: null,
      expiresLedger: null,
      readAtLedger,
      lap: null,
    }
  const why =
    found.health !== 1
      ? 'the public dollar has stopped'
      : found.expires_ledger < readAtLedger
        ? 'the last report about the public dollar is too old'
        : null
  return {
    good: !why,
    why,
    measuredLedger: found.measured_ledger,
    expiresLedger: found.expires_ledger,
    readAtLedger,
    lap: Buffer.from(found.digest).toString('hex'),
  }
}

/** Runs a whole orbit. Everything it knows is in the store, so it can pick up where a stopped worker left it. */
export async function conduct(run: RunRow, o: Options): Promise<void> {
  const { store, chain, manifest, wake, pause = 2_000 } = o
  const { id } = run
  await advance(store, id)
  const began = Date.now()
  let halted: string | null = null
  let noNewsSince: number | null = null
  const seenOver = new Map<string, number>()
  let health = await saved(store, id)

  for (;;) {
    if (o.stopping()) return // The next worker goes on from here.
    const parts = await store.partsOf(id)
    const waiting = parts.filter(p => {
      if (!isOver(p)) return true
      if (!seenOver.has(p.id)) seenOver.set(p.id, Date.now())
      return !p.bundle && Date.now() - seenOver.get(p.id)! < (o.waitForReceipt ?? WAIT_FOR_RECEIPT)
    })
    await mark(store, id, parts, waiting)
    const ready = next(parts.filter(p => !waiting.includes(p)).concat(waiting.map(p => ({ ...p, state: 'RUNNING', report: null }))))

    if (ready.length && !halted) {
      if ((await store.run(id))!.cancelled) halted = 'the orbit was cancelled'
      else {
        const now = await readHealth(chain, manifest).catch(
          (error): Health | null => (console.error('registry:', (error as Error).message), null),
        )
        if (now?.good) {
          noNewsSince = null
          if (!health) await store.note(id, 'orbit.health', (health = now))
          for (const leg of ready) await begin(leg, id, parts, o)
          wake()
          continue
        }
        // A stopped dollar stops us at once. Missing news gets a little time first.
        const stopped = now?.why === 'the public dollar has stopped'
        noNewsSince ??= Date.now()
        if (stopped || Date.now() - noNewsSince >= (o.waitForNews ?? WAIT_FOR_NEWS))
          halted = now?.why ?? 'we could not read the public dollar from Stellar'
      }
    }
    if (!waiting.length && (halted || !ready.length)) return finish(run, parts, health, halted, o)
    if (Date.now() - began > TOO_LONG) throw new Error('a leg never came to an end')
    await sleep(pause)
  }
}

/** The leg's name is the key, so asking twice can never start it twice. */
async function begin(leg: LegInfo, id: string, parts: Part[], { store }: Options) {
  const actor = `orbit:${id}`
  if (leg.route === 'plan')
    return void (await store.plans.create({ id: randomUUID(), actor, key: leg.id, terms: await trial(leg.id), parent: id }))
  const make = (params: Record<string, string>, steps: string[]) =>
    store.createRun(randomUUID(), { network: 'testnet', actor, idempotencyKey: leg.id, route: leg.route, params, steps, parent: id })
  if (leg.route === 'R01') return void (await make({ atoms: ONE }, R01_STEPS))
  const journey = JOURNEYS.find(j => j.id === leg.route)!
  const dollar = leg.after.length ? leftBy(parts.find(p => p.name === leg.after[0]))! : '0'
  await make(
    leg.carries ? { dollar } : {},
    stepsOf(journey, leg.carries).map(s => s.name),
  )
}
async function trial(name: string): Promise<PlanTerms> {
  if (name === 'february') return fromMoment(await load('february'), 'empty-market')
  if (name === 'august') return fromMoment(await load('august'), 'first-loss')
  return testCase()
}

async function finish(run: RunRow, parts: Part[], health: Health | null, halted: string | null, { store, keys }: Options) {
  const report = buildReport(parts, {
    runId: run.id,
    startedAt: run.created_at.toISOString(),
    endedAt: new Date().toISOString(),
    health,
    halted,
  })
  for (const [seq, leg] of report.legs.entries())
    if (leg.result === 'not started') await step(store, run.id, seq, 'CANCELLED', { why: leg.why })
  if ((await store.runState(run.id)) === 'RUNNING') await store.moveRun(run.id, 'RECONCILING')
  await store.moveRun(run.id, report.state, { ...report.counts, dollar: report.dollar?.ended ?? null })
  await store.saveResult(run.id, report, sealOrbit(report, await store.events(run.id), keys.evidence))
}

/** Shows each leg as a step of the orbit, with the run that did it. */
async function mark(store: Store, id: string, parts: Part[], waiting: Part[]) {
  for (const part of parts) {
    const seq = LEGS.findIndex(l => l.id === part.name)
    await step(store, id, seq, 'OBSERVED', { leg: part.name, child: part.id })
    if (waiting.includes(part)) continue
    const good = part.report && (part.state === 'COMPLETED' || part.state === 'as expected')
    await step(store, id, seq, good ? 'CHECKED' : 'REJECTED_PREFLIGHT', { leg: part.name, ended: part.state, left: leftBy(part) })
  }
}
async function step(
  store: Store,
  id: string,
  seq: number,
  to: 'OBSERVED' | 'CHECKED' | 'REJECTED_PREFLIGHT' | 'CANCELLED',
  body: Record<string, unknown>,
) {
  const now = (await store.run(id))!.steps[seq]!.state
  if (now === 'PENDING' ? to === 'CANCELLED' || to === 'OBSERVED' : now === 'OBSERVED' && to !== 'OBSERVED')
    await store.moveStep(id, seq, to, body)
}

async function advance(store: Store, id: string) {
  const path = ['VALIDATING', 'PLANNED', 'READY', 'RUNNING'] as const
  const at = path.indexOf((await store.runState(id)) as (typeof path)[number])
  if (at >= 0) for (const state of path.slice(at + 1)) await store.moveRun(id, state)
}
const saved = async (store: Store, id: string) =>
  ((await store.events(id)).find(e => e.kind === 'orbit.health')?.body as Health | undefined) ?? null
