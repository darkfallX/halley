/** Client for the Halley API. Uses only `fetch`, so it runs in browsers and in Node. */
export type RunState = 'REQUESTED' | 'VALIDATING' | 'PLANNED' | 'READY' | 'RUNNING' | 'RECONCILING' | 'COMPLETED' | 'PARTIAL' | 'BLOCKED' | 'FAILED' | 'RECOVERY_REQUIRED'
export const FINISHED: readonly RunState[] = ['COMPLETED', 'PARTIAL', 'BLOCKED', 'FAILED', 'RECOVERY_REQUIRED']

export type Stop = { step: string; venue: string; venueName: string; fault: 'route' | 'ours'; code: number | null; reason: string }
export type Leg = { name: string; hash: string; ledger: number; paid: string; received: string; floor: string; networkFee: string }
export type Report = {
  runId: string
  owner: string
  state: RunState
  legs: Leg[]
  refusal: { hash: string; ledger: number; code: number; amount: string; networkFee: string } | null
  stoppedAt: Stop | null
  accounting: { deployed: string; returned: string; principalDelta: string; returnBps: string; leftOver: string; networkFees: string }
}
export type Run = { id: string; route: string; state: RunState; amount: string; public: boolean; createdAt: string; steps: { name: string; state: string }[]; report: Report | null }
export type RunEvent = { seq: number; kind: string; at: string; body: Record<string, unknown> }
export type Status = {
  network: string
  dollar: 'home' | 'travelling' | 'stopped' | 'unknown'
  /** A lap is on its way right now, whatever the last one showed. */
  travelling: boolean
  /** The last lap that told us something about the route. */
  lastLap: Run | null
  /** Most recent lap that brought the dollar home. */
  lastHome: string | null
  laps: { state: RunState; at: string; id: string }[]
  everyMinutes: number | null
  waiting: number
  readyAccounts: number
}

/**
 * - `healthy`: it would work, inside our limits
 * - `degraded`: it would work, but part of the place is switched off
 * - `unsafe_under_policy`: it would lose more than we allow
 * - `unavailable`: the place said no
 * - `stale`: our data was too old or did not line up
 * - `unknown`: we could not find out, which says nothing about the place
 */
export type PaperState = 'healthy' | 'degraded' | 'unsafe_under_policy' | 'unavailable' | 'stale' | 'unknown'
/** Amounts are whole base units with 7 decimals. A loss below zero is a gain. */
export type PaperStop = {
  venue: string
  from: string
  to: string
  /** `quoted` by the contract or exchange itself, or worked out from the contract's own numbers. */
  basis: 'quoted' | 'calculated'
  paid: string
  received: string | null
  fair: string | null
  lossBps: number | null
  via: string[]
  state: PaperState
  /** Whose problem it is, when there is one. */
  fault: 'market' | 'prices' | 'ours' | null
  why: string | null
}
export type PaperLap = { route: string; name: string; amount: string; state: PaperState; returned: string | null; lossBps: number | null; stoppedAt: string | null; why: string | null; stops: PaperStop[] }
export type Price = { usd: string | null; used: { source: string; usd: string; at: number }[]; rejected: { source: string; why: string }[] }
/** One read-only look at the real network. Nothing was sent, and no real money moved. */
export type Observation = {
  network: 'mainnet'
  kind: 'read-only'
  at: string
  provider: string | null
  skippedProviders: string[]
  ledgers: { from: number; to: number } | null
  prices: Record<string, Price>
  /** What the company behind each coin can do to someone who holds it. Null if we could not find out. */
  issuers: Record<string, { mustApproveHolders: boolean; canFreeze: boolean; canTakeBack: boolean } | null>
  laps: PaperLap[]
  /** Contracts whose code is no longer the code we looked at. */
  changedCode: string[]
  problems: string[]
  inputs: { from: string; sha256: string }[]
}
export type RouteWatch = {
  route: string
  name: string
  amount: string
  now: PaperState
  /** Changes only after 2 bad looks in a row, or 3 good ones. */
  confirmed: 'good' | 'bad' | 'unknown'
}
export type Mirror = {
  latest: Observation | null
  digest: string | null
  /** False when the last look is too old to rely on. */
  current: boolean
  routes: RouteWatch[]
  looks: number
  since: string | null
  events: { saved: number; lastLedger: number | null; gaps: { from: number; to: number }[] }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export class Halley {
  readonly base: string
  #token: string | null = null
  constructor(base = '') {
    this.base = base.replace(/\/$/, '')
  }

  status = () => this.#get<Status>('/v1/status')
  /** The latest read-only look at the real network. */
  mirror = () => this.#get<Mirror>('/v1/mirror')
  run = (id: string) => this.#get<Run>(`/v1/runs/${id}`)

  /** Starts a lap. Repeating it with the same key gives back the same lap. */
  async startLap(amount = '1', key: string = crypto.randomUUID()): Promise<{ id: string; created: boolean }> {
    this.#token ??= (await this.#send<{ token: string }>('/v1/sessions', {})).token
    return this.#send('/v1/runs', { route: 'R01', amount }, { authorization: `Bearer ${this.#token}`, 'idempotency-key': key })
  }

  /** The signed receipt. It is made just after a lap's last event, so this waits a few seconds for it. */
  async receipt(id: string): Promise<Record<string, string>> {
    for (let tries = 1; ; tries++) {
      try {
        return await this.#get(`/v1/runs/${id}/receipt`)
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'NO_RECEIPT') || tries === 20) throw error
        await new Promise(done => setTimeout(done, 250))
      }
    }
  }

  /** Every event of a lap, in order, until it finishes. Reconnects where it left off. */
  async *watch(id: string, after = -1): AsyncGenerator<RunEvent> {
    for (let failures = 0; ; ) {
      try {
        const answer = await fetch(`${this.base}/v1/runs/${id}/events`, { headers: { 'last-event-id': String(after) } })
        if (!answer.ok || !answer.body) throw await problem(answer)
        let text = ''
        for await (const chunk of answer.body.pipeThrough(new TextDecoderStream())) {
          text += chunk
          for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
            const data = /^data: (.*)$/m.exec(text.slice(0, end))?.[1]
            text = text.slice(end + 2)
            if (!data) continue
            const event: RunEvent = JSON.parse(data)
            failures = 0
            after = event.seq
            yield event
            if (event.kind === 'run.state' && FINISHED.includes(event.body.to as RunState)) return
          }
        }
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) throw error
        if (++failures > 15) throw error
      }
      await new Promise(done => setTimeout(done, Math.min(5_000, 500 * 2 ** failures)))
    }
  }

  async #get<T>(path: string): Promise<T> {
    const answer = await fetch(this.base + path)
    if (!answer.ok) throw await problem(answer)
    return answer.json() as Promise<T>
  }
  async #send<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    const answer = await fetch(this.base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    if (!answer.ok) throw await problem(answer)
    return answer.json() as Promise<T>
  }
}

async function problem(answer: Response) {
  const body = (await answer.json().catch(() => ({}))) as { code?: string; message?: string }
  return new ApiError(answer.status, body.code ?? 'UNKNOWN', body.message ?? `the server answered ${answer.status}`)
}
