type Failure = { code?: string; syscall?: string; errors?: Failure[] }

/** True when the request never got as far as the other side, so nobody can have acted on it. */
function neverLeft(why: Failure | undefined): boolean {
  if (!why) return false
  if (why.errors?.length) return why.errors.every(neverLeft)
  return why.code === 'UND_ERR_CONNECT_TIMEOUT' || why.syscall === 'connect' || why.syscall === 'getaddrinfo'
}

/**
 * Before 22.23.4, Node's own `fetch` can wait for ever: when the time limit strikes after a compressed answer has arrived and before it
 * is unpacked, nothing more comes, not even an error. So this reads the whole answer first, and stops by itself when the limit strikes.
 * It also gives Stellar's library a whole answer or an error, because that library takes an answer that breaks off for an empty one.
 */
export function ending(ask: typeof fetch): typeof fetch {
  return async (input, init) => {
    const answer = await ask(input, init)
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null)
    if (!signal || !answer.body) return answer
    const all = await new Promise<ArrayBuffer>((done, fail) => {
      const stop = () => fail(signal.reason)
      if (signal.aborted) return stop()
      signal.addEventListener('abort', stop, { once: true })
      answer
        .arrayBuffer()
        .then(done, fail)
        .finally(() => signal.removeEventListener('abort', stop))
    })
    return new Response(all, answer)
  }
}

type Patience = {
  /** How long to keep trying, in milliseconds. */ forMs?: number
  waitMs?: number /** Hosts where asking twice is always harmless, whatever we ask. */
  harmless?: string[]
}

/**
 * Wraps `fetch` so that a short loss of internet does not end a lap half way. It only repeats what is safe to repeat:
 * a request that never left this machine, a plain read, or anything asked of a `harmless` host. An answer, even a
 * refusal, is passed on as it is. A caller's own time limit still counts, and always ends the wait.
 */
export function patient(ask: typeof fetch, { forMs = 45_000, waitMs = 500, harmless = [] }: Patience = {}): typeof fetch {
  const once = ending(ask)
  return async (input, init) => {
    const request = input instanceof Request ? input : null
    const method = init?.method ?? request?.method ?? 'GET'
    const signal = init?.signal ?? request?.signal
    const reads = method === 'GET' || method === 'HEAD' || harmless.includes(new URL(request?.url ?? String(input)).host)
    const usedUp = init?.body instanceof ReadableStream // the first try takes it all
    const until = Date.now() + forMs
    for (let wait = waitMs; ; wait = Math.min(wait * 2, 5_000)) {
      try {
        return await once(request ? request.clone() : input, init)
      } catch (error) {
        const safe = !usedUp && error instanceof TypeError && (reads || neverLeft(error.cause as Failure | undefined))
        if (!safe || signal?.aborted || Date.now() + wait > until) throw error
        await new Promise(done => setTimeout(done, wait))
      }
    }
  }
}
