type Failure = { code?: string; syscall?: string; errors?: Failure[] }

/** True when the request never got as far as the other side, so nobody can have acted on it. */
function neverLeft(why: Failure | undefined): boolean {
  if (!why) return false
  if (why.errors?.length) return why.errors.every(neverLeft)
  return why.code === 'UND_ERR_CONNECT_TIMEOUT' || why.syscall === 'connect' || why.syscall === 'getaddrinfo'
}

type Patience = {
  /** How long to keep trying, in milliseconds. */ forMs?: number
  waitMs?: number /** Hosts where asking twice is always harmless, whatever we ask. */
  harmless?: string[]
}

/**
 * Wraps `fetch` so that a short loss of internet does not end a lap half way. It only repeats what is safe to repeat:
 * a request that never left this machine, a plain read, or anything asked of a `harmless` host. An answer, even a
 * refusal, is passed on as it is. A caller's own time limit still counts.
 */
export function patient(ask: typeof fetch, { forMs = 45_000, waitMs = 500, harmless = [] }: Patience = {}): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : null
    const method = init?.method ?? request?.method ?? 'GET'
    const signal = init?.signal ?? request?.signal
    const reads = method === 'GET' || method === 'HEAD' || harmless.includes(new URL(request?.url ?? String(input)).host)
    const once = init?.body instanceof ReadableStream // it is used up by the first try
    const until = Date.now() + forMs
    for (let wait = waitMs; ; wait = Math.min(wait * 2, 5_000)) {
      try {
        return await ask(request ? request.clone() : input, init)
      } catch (error) {
        const safe = !once && error instanceof TypeError && (reads || neverLeft(error.cause as Failure | undefined))
        if (!safe || signal?.aborted || Date.now() + wait > until) throw error
        await new Promise(done => setTimeout(done, wait))
      }
    }
  }
}
