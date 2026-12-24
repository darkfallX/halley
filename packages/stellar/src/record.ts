import { TESTNET } from './index.ts'

/** The other side could not be reached or gave nothing usable. It says nothing about what we asked, so never call it a "no". */
export class NoAnswer extends Error {}

/** True for a lost connection too, wherever it happened. */
export const isNoAnswer = (error: unknown) =>
  error instanceof NoAnswer ||
  (error instanceof TypeError && error.message === 'fetch failed') ||
  (error instanceof DOMException && error.name === 'TimeoutError')

/** Asks Stellar's public record of the test network. Null means that it answered, and has no such thing. */
export async function publicRecord<T>(path: string, { forMs = 120_000, eachMs = 20_000 } = {}): Promise<T | null> {
  const began = Date.now()
  for (let wait = 500; ; wait = Math.min(wait * 2, 5_000)) {
    let why: string
    try {
      const answer = await fetch(TESTNET.horizon + path, { signal: AbortSignal.timeout(eachMs) })
      if (answer.status === 404) return null
      if (answer.ok) return (await answer.json()) as T
      why = `it answered ${answer.status}`
      if (answer.status < 500 && answer.status !== 429 && answer.status !== 408) throw new Error(`Stellar's public record refused: ${why}`)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Stellar's public record refused")) throw error
      why = error instanceof Error ? error.message : String(error)
    }
    if (Date.now() - began + wait > forMs) throw new NoAnswer(`Stellar's public record gave no usable answer: ${why}`)
    await new Promise(done => setTimeout(done, wait))
  }
}
