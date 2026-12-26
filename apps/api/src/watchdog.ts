import { Worker } from 'node:worker_threads'

const MINUTE = 60_000
/** What the server says about itself, over and over. `at` stands still when the server itself does. */
export type Sign = { at: number; lapsOver: number; onHold: boolean }

/** How long the laps may be quiet. Laps that leave more than ten minutes apart need more than twenty. */
export const longestQuiet = (everyMinutes: number) => Math.max(20, everyMinutes + 10) * MINUTE

/**
 * Notices that no lap comes to an end any more, whatever the reason: a question that never gets an answer, a database that hangs, or
 * a program that is stuck. A lap that failed has ended too, so a silent Stellar is no reason to start again.
 */
export class Patience {
  readonly #longest: number
  readonly #each: number
  #last: Sign | null = null
  #lookedAt: number
  #quiet = 0
  constructor(longest: number, each: number, now: number) {
    this.#longest = longest
    this.#each = each
    this.#lookedAt = now
  }
  /** Meant for every `each` milliseconds. Gives the reason to start again, or null while there is none. */
  look(now: number, sign: Sign | null): string | null {
    // Only time in which we were awake counts. A laptop that slept all night has not been waiting for a lap.
    this.#quiet += Math.min(Math.max(0, now - this.#lookedAt), 2 * this.#each)
    this.#lookedAt = now
    if (sign && (sign.onHold || sign.lapsOver !== this.#last?.lapsOver)) this.#quiet = 0
    this.#last = sign
    if (this.#quiet < this.#longest) return null
    const stuck = !sign || now - sign.at > Math.max(MINUTE, 4 * this.#each)
    const minutes = Math.round(this.#quiet / MINUTE)
    return `No lap has ended for ${minutes} minutes, although laps are due${stuck ? ', and the program itself is stuck' : ''}. Ending it, so that it can be started again.`
  }
}

export type ThreadData = { longest: number; each: number }

/**
 * Keeps an eye on the laps from a thread of its own, because a program that is stuck cannot notice that. `stop` is for a normal end.
 * `end` is what happens when the thread's patience is over and the program can still listen.
 */
export function watchOver(o: {
  longest: number
  lapsOver: () => number
  onHold: () => Promise<boolean>
  each?: number
  end?: () => void
}): { stop: () => Promise<unknown> } {
  const { longest, each = 15_000, end = () => process.exit(1) } = o
  const thread = new Worker(new URL('./watchdog-thread.ts', import.meta.url), {
    workerData: { longest, each } satisfies ThreadData,
    // Options that the program was started with can keep a thread from starting.
    execArgv: [],
  })
  thread.unref()
  thread.on('message', end)
  thread.on('error', error => console.error('watchdog:', error.message))
  // The database may be what hangs, so nothing waits for this answer. Until it comes, the last one counts.
  let [onHold, asking] = [false, false]
  const say = () => {
    thread.postMessage({ at: Date.now(), lapsOver: o.lapsOver(), onHold } satisfies Sign)
    if (asking) return
    asking = true
    o.onHold()
      .then(answer => (onHold = answer))
      .catch(() => {})
      .finally(() => (asking = false))
  }
  say()
  const timer = setInterval(say, each)
  timer.unref()
  return { stop: () => (clearInterval(timer), thread.terminate()) }
}
