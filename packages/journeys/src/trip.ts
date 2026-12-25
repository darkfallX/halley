import type { Keypair, xdr } from '@stellar/stellar-sdk'
import type { Store } from '@orbit/db'
import { type Manifest, transact } from '@orbit/routes'
import { type JourneyInfo, type JourneyReport, type JourneyStep, type JourneyTx, type Move, OUR_SIDE, type Proof } from '@orbit/sdk'
import { type Chain, Refused, TESTNET } from '@orbit/stellar'
import { arcWasSilent } from './crossing.ts'
import { AppFault, withoutPage } from './fault.ts'
import { type Coin, coinId } from './money.ts'

export type Watch = [owner: string, coin: Coin]
/** One dollar that several trips carry in turn. `atoms` is 0 until the first of them buys it. */
export type Dollar = { account: Keypair; atoms: bigint }
/** Test prices are nonsense, and can turn one dollar into many. Never more than one is carried on. */
const ONE_DOLLAR = 10_000_000n
type Draft = Parameters<Chain['sign']>[0]
type Send = {
  from: Keypair
  /** Anyone else whose signature it needs. */
  signers?: Keypair[]
  /** A contract call, ordinary operations, or a transaction someone else prepared. */
  call?: xdr.Operation
  classic?: xdr.Operation[]
  draft?: Draft
  /** Balances to measure before and after. */
  watch: Watch[]
  protectedBy: string
  /** Called with the hash just before it is sent. */
  saved?: (hash: string) => Promise<void>
}
export type Sent = {
  hash: string
  ledger: number
  value: unknown /** Change in each watched balance, in the order asked. Network fees are left out. */
  changed: bigint[]
}

/** Every trip through a real app. Each step sends at most one transaction, saves its hash first, and measures what really moved. */
export class Trip {
  readonly chain: Chain
  readonly store: Store
  readonly manifest: Manifest
  readonly id: string
  readonly steps: JourneyStep[]
  readonly limits: string[] = []
  readonly #info: JourneyInfo
  readonly #startedAt = new Date().toISOString()
  readonly #secrets: string[] = []
  /** Set when another trip handed its dollar to this one, or will be handed ours. */
  readonly dollar: Dollar | null
  #carried: JourneyReport['dollar'] = null
  /** How often something secret was about to be written down. */
  leaks = 0

  constructor(o: { chain: Chain; store: Store; manifest: Manifest; id: string; info: JourneyInfo; dollar?: Dollar | null }) {
    ;({ chain: this.chain, store: this.store, manifest: this.manifest, id: this.id } = o)
    this.dollar = o.dollar ?? null
    this.#info = o.info
    this.steps = o.info.steps.map(s => ({ ...s, result: 'not reached', protectedBy: null, facts: {}, checks: [], tx: null, why: null }))
  }

  /** From now on these can never be written in a report, an event or an error, whatever the code tries. */
  keepSecret(...secrets: string[]) {
    this.#secrets.push(...secrets)
  }
  clean<T>(said: T): T {
    if (!this.#secrets.length || said === undefined) return said
    let written = JSON.stringify(said)
    for (const secret of this.#secrets) {
      if (!written.includes(secret)) continue
      this.leaks++
      written = written.replaceAll(secret, '[secret]')
    }
    return JSON.parse(written) as T
  }

  arrived(account: string, atoms: bigint) {
    this.#carried = { account, arrived: atoms.toString(), left: null, setAside: '0' }
  }
  /** What came back at the end. Until this is called, the dollar has not come home. */
  handOn(atoms: bigint) {
    if (!this.#carried) throw new Error('no dollar arrived on this trip')
    const left = atoms < ONE_DOLLAR ? atoms : ONE_DOLLAR
    Object.assign(this.#carried, { left: left.toString(), setAside: (atoms - left).toString() })
  }

  /** Runs the next step. Steps must be taken in order, and by name, so that a report cannot be mislabelled. */
  async step<T>(name: string, work: (step: Step) => Promise<T>): Promise<T> {
    const seq = this.steps.findIndex(s => s.result === 'not reached')
    if (this.steps[seq]?.name !== name) throw new Error(`the next step is "${this.steps[seq]?.name}", not "${name}"`)
    const step = new Step(this, seq, this.steps[seq])
    try {
      const answer = await work(step)
      await step.close()
      return answer
    } catch (error) {
      this.steps[seq].result = 'failed'
      this.steps[seq].why = this.clean(plainError(error))
      await step.giveUp(this.steps[seq].why)
      throw error
    }
  }

  async finish(problem: unknown): Promise<JourneyReport> {
    if (this.leaks) problem ??= new Error('something secret was about to be written down. It was blocked')
    for (const [seq, s] of this.steps.entries())
      if (s.result === 'not reached') await this.store.moveStep(this.id, seq, 'CANCELLED', { why: 'an earlier step did not work' })
    await this.store.moveRun(this.id, 'RECONCILING')
    // A payment we lost sight of must be looked up, never written off.
    const lost = (await this.store.run(this.id))!.steps.some(s => s.state === 'SUBMITTED' || s.state === 'UNKNOWN_SUBMISSION')
    const state = lost ? 'RECOVERY_REQUIRED' : !problem ? 'COMPLETED' : this.steps.some(s => s.tx) ? 'PARTIAL' : 'FAILED'
    const report: JourneyReport = {
      runId: this.id,
      route: this.#info.id,
      name: this.#info.name,
      state,
      startedAt: this.#startedAt,
      endedAt: new Date().toISOString(),
      missing: this.steps.filter(s => s.result === 'not possible here').map(s => `${s.what}: ${s.why}`),
      steps: this.steps,
      dollar: this.#carried ?? null,
      limits: this.limits,
      problem: problem
        ? `${problem instanceof AppFault || problem instanceof Refused ? '' : OUR_SIDE}${this.clean(plainError(problem))}`
        : null,
    }
    if (!lost) await this.store.release(this.id)
    await this.store.moveRun(this.id, state, { missing: report.missing.length, problem: report.problem })
    return report
  }
}

export class Step {
  readonly #trip: Trip
  readonly #seq: number
  readonly #out: JourneyStep
  #state: 'new' | 'seen' | 'priced' | 'closed' = 'new'

  constructor(trip: Trip, seq: number, out: JourneyStep) {
    this.#trip = trip
    this.#seq = seq
    this.#out = out
  }
  #move(to: Parameters<Store['moveStep']>[2], body: Record<string, unknown> = {}) {
    return this.#trip.store.moveStep(this.#trip.id, this.#seq, to, this.#trip.clean(body))
  }

  /** The transaction this step ended in, if it has one yet. */
  get hash() {
    return this.#out.tx?.hash
  }

  /** What we saw before deciding anything. */
  async see(facts: Record<string, unknown>) {
    this.note(facts)
    if (this.#state === 'new') await this.#move('OBSERVED', { app: this.#out.app, ...text(facts) })
    this.#state = 'seen'
  }
  async #priced(facts: Record<string, unknown> = {}) {
    if (this.#state === 'new') await this.see({})
    if (this.#state === 'seen') await this.#move('QUOTED', text(facts))
    this.#state = 'priced'
  }
  note(facts: Record<string, unknown>) {
    Object.assign(this.#out.facts, this.#trip.clean(text(facts)))
  }

  /** A check that fails stops the trip: going on would mean building on something untrue. */
  check(what: string, expected: unknown, found: unknown, proof: Proof) {
    const [a, b] = [String(expected), String(found)]
    this.#out.checks.push(this.#trip.clean({ what, expected: a, found: b, ok: a === b, proof }))
    if (a !== b) throw new AppFault(`${what}: expected ${a}, found ${b}`)
  }

  async send(o: Send): Promise<Sent> {
    const { outcome, changed } = await this.#transact(o, false)
    if (outcome.status !== 'success') throw new Error(`transaction ${outcome.hash} failed`)
    await this.#move('RECONCILED', { moves: this.#out.tx!.moves })
    this.#close('done')
    return { hash: outcome.hash, ledger: outcome.ledger, value: outcome.value, changed }
  }

  /** Sends something the network must turn down. It costs a fee, and nothing else may change. */
  async sendToFail(o: Send, reason: string) {
    const { outcome, changed } = await this.#transact(o, true)
    this.check('Stellar turned it down', 'failed', outcome.status, 'failed on-chain')
    this.check('the reason Stellar gave', reason, (await this.#trip.chain.failureNames(outcome.hash)).join(), 'failed on-chain')
    this.check('nothing moved except the network fee', o.watch.map(() => 0n).join(), changed.join(), 'read')
    this.#close('refused, as it should be')
    return outcome
  }

  async #transact(o: Send, mayFail: boolean) {
    const { chain, store, id } = this.#trip
    const owner = o.from.publicKey()
    this.#out.protectedBy = o.protectedBy
    await this.#priced()
    const draft = o.draft ?? (o.call ? await chain.simulate(owner, o.call) : await chain.draft(owner, o.classic!))
    await this.#move('SIMULATED', o.classic ? { note: 'an ordinary Stellar operation, which cannot be simulated' } : {})
    await this.#move('POLICY_CHECKED', { protectedBy: o.protectedBy })
    const before = await this.#balances(o.watch)
    const outcome = await transact(
      { chain, store, account: o.from, id, ...(o.signers ? { signers: o.signers } : {}), ...(o.saved ? { saved: o.saved } : {}), mayFail },
      this.#seq,
      draft,
    )
    const fee = outcome.feePaid
    const after = await this.#balances(o.watch)
    // The fee is real, but it is not part of the trade. It is reported on its own.
    const changed = o.watch.map(([who, coin], i) => after[i]! - before[i]! + (coin.issuer === null && who === owner ? fee : 0n))
    this.#out.tx = {
      network: TESTNET.name,
      hash: outcome.hash,
      ledger: outcome.ledger,
      ok: outcome.status === 'success',
      sentBy: 'us',
      fee: fee.toString(),
      moves: moves(o.watch, changed),
    }
    return { outcome, changed }
  }
  #balances(watch: Watch[]) {
    return Promise.all(watch.map(([who, coin]) => this.#trip.chain.balance(coin.contract, who)))
  }

  /**
   * For apps that send the transaction themselves. We cannot know its hash first, so we save what we signed for,
   * then look the transaction up ourselves instead of trusting what the app says about it.
   */
  async handOver<T extends { hash: string }>(o: {
    to: string
    protectedBy: string
    order: Record<string, unknown>
    watch: Watch[]
    work: () => Promise<T>
  }): Promise<T & Sent> {
    const { chain } = this.#trip
    this.#out.protectedBy = o.protectedBy
    await this.#priced()
    await this.#move('SIMULATED')
    await this.#move('POLICY_CHECKED', { protectedBy: o.protectedBy })
    const before = await this.#balances(o.watch)
    for (const state of ['RESERVED', 'AUTHORIZED'] as const) await this.#move(state)
    await this.#move('SUBMITTED', { handedTo: o.to, ...text(o.order) })
    const answer = await o.work()
    const outcome = await chain.settle(answer.hash, Math.floor(Date.now() / 1000) + 60)
    if (outcome.status !== 'success') throw new AppFault(`${o.to} says it sent ${answer.hash}, but it ended as ${outcome.status}`)
    await this.#move('CONFIRMED', { hash: outcome.hash, ledger: outcome.ledger })
    const after = await this.#balances(o.watch)
    const changed = after.map((a, i) => a - before[i]!)
    this.#out.tx = {
      network: TESTNET.name,
      hash: outcome.hash,
      ledger: outcome.ledger,
      ok: true,
      sentBy: o.to,
      fee: outcome.feePaid.toString(),
      moves: moves(o.watch, changed),
    }
    await this.#move('RECONCILED', { moves: this.#out.tx.moves })
    this.#close('done')
    return { ...answer, ledger: outcome.ledger, value: outcome.value, changed }
  }

  /** For the other network. `run` must save the hash through `saved` before it sends anything. */
  async elsewhere(o: {
    protectedBy: string
    sentBy: string
    run: (saved: (hash: string) => Promise<void>) => Promise<Omit<JourneyTx, 'sentBy'>>
  }) {
    this.#out.protectedBy = o.protectedBy
    await this.#priced()
    for (const state of ['SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const) await this.#move(state)
    let known = false
    const tx = await o.run(async hash => {
      known = true
      await this.#move('SUBMITTED', { hash, network: 'arc-testnet' })
    })
    // Someone else sent this one, so we first hear of it when it has already happened.
    if (!known) await this.#move('SUBMITTED', { hash: tx.hash, network: tx.network, handedTo: o.sentBy })
    this.#out.tx = { ...tx, sentBy: o.sentBy }
    if (!tx.ok) throw new AppFault(`transaction ${tx.hash} failed`)
    await this.#move('CONFIRMED', { hash: tx.hash, ledger: tx.ledger })
    await this.#move('RECONCILED', { moves: tx.moves })
    this.#close('done')
    return this.#out.tx
  }

  /** Asks for something that must be refused before anything is sent. `code` is the app's own reason. */
  async mustRefuse(what: string, code: number | string, ask: () => Promise<unknown>) {
    if (this.#state === 'new') await this.see({})
    this.check(what, code, await reasonFor(ask), 'simulated')
  }
  /** Ends a step whose whole point was a refusal. */
  async refused(protectedBy: string) {
    this.#out.protectedBy = protectedBy
    await this.#move('REJECTED_PREFLIGHT', { refused: this.#out.checks.map(c => c.what) })
    this.#close('refused, as it should be')
  }

  async notHere(why: string) {
    this.#out.why = why
    await this.#move(this.#state === 'new' ? 'UNSUPPORTED' : 'REJECTED_PREFLIGHT', { why })
    this.#close('not possible here')
  }

  #close(result: JourneyStep['result']) {
    this.#out.result = result
    this.#state = 'closed'
  }
  /** A step that sent nothing has only looked. */
  async close() {
    if (this.#state === 'closed') return
    if (this.#state === 'new') await this.see({})
    if (this.#state === 'priced') throw new Error('a priced step has to end in a transaction or a refusal')
    await this.#move('CHECKED')
    this.#close('done')
  }
  async giveUp(why: string) {
    if (this.#state === 'closed' || this.#out.tx) return
    // Once it has been handed over we can no longer say that nothing happened.
    await this.#move(this.#state === 'new' ? 'REJECTED_PREFLIGHT' : 'CANCELLED', { why }).catch(() =>
      this.#move('UNKNOWN_SUBMISSION', { why }).catch(() => {}),
    )
  }
}

const moves = (watch: Watch[], changed: bigint[]): Move[] =>
  watch.flatMap(([who, coin], i) => (changed[i] ? [{ who, coin: coinId(coin), atoms: changed[i].toString() }] : []))
const text = (facts: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(facts).map(([k, v]) => [
      k,
      typeof v === 'string' ? v : JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)),
    ]),
  )
export const plainError = (error: unknown) =>
  withoutPage(error instanceof Error ? briefly(error) : JSON.stringify(error))
    .replace(/^(TypeError: )?fetch failed$/, 'we lost our own connection')
    .slice(0, 400)
/** The library for Arc puts its whole request in the message. A person only needs to know who did not answer, or what was said. */
function briefly(error: Error): string {
  const { shortMessage, details = '' } = error as { shortMessage?: string; details?: string }
  if (!shortMessage) return error.message
  if (arcWasSilent(error)) return `Arc's test server gave no usable answer (${details.slice(0, 100)})`
  return `${shortMessage} ${details}`.replace(/\s+/g, ' ').trim()
}

/** Why something was refused: a contract's code, or 0 if it was allowed. A broken connection is not a refusal, so it is thrown. */
export async function reasonFor(ask: () => Promise<unknown>): Promise<number | string> {
  try {
    await ask()
    return 0
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    return error.code ?? (/Error\((\w+, \w+)\)/.exec(error.message)?.[1] || error.message.slice(0, 120))
  }
}
