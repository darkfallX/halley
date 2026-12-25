/** As long as a lap waits for Stellar. */
const LONGEST_MS = 180_000

/**
 * Asks again until the answer can be used, so that one bad moment does not end a whole trip. Only for questions that are safe
 * to ask twice. When the time is up, it gives what the last try got.
 */
export async function patiently<T>(
  ask: () => Promise<T>,
  { good = () => true, longest = LONGEST_MS, pause = 2_000 }: { good?: (answer: T) => boolean; longest?: number; pause?: number } = {},
): Promise<T> {
  const until = Date.now() + longest
  for (;;) {
    const isLast = Date.now() >= until
    try {
      const answer = await ask()
      if (isLast || good(answer)) return answer
    } catch (error) {
      if (isLast) throw error
    }
    await new Promise(done => setTimeout(done, pause))
  }
}
