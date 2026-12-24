import { type KeyObject, randomBytes, randomUUID, sign } from 'node:crypto'
import type { Delivery, Store } from '@orbit/db'
import { type Allow, NotAllowed, post } from './address.ts'

/** Seconds to wait after each try that failed. After the last one it is put aside, and can still be read. */
export const RETRY_AFTER = [5, 30, 120, 600, 3_600]
const AT_ONCE = 8

/** The signature covers the number and the time too, so an old message cannot be sent again as if it were new. */
export function signedHeaders(id: string, body: string, key: KeyObject, at = Math.floor(Date.now() / 1_000)): Record<string, string> {
  return {
    'halley-id': id,
    'halley-time': String(at),
    'halley-signature': sign(null, Buffer.from(`halley-alert.${id}.${at}.${body}`), key).toString('base64'),
  }
}

/** Whoever wants alerts must show that the address is theirs, by repeating a random word that we send there. */
export async function greet(url: string, key: KeyObject, o: Allow = {}) {
  const challenge = randomBytes(16).toString('hex')
  const body = JSON.stringify({ type: 'hello', challenge })
  const answer = await post(url, signedHeaders(randomUUID(), body, key), body, o).catch((error: unknown) => {
    if (error instanceof NotAllowed) throw error
    return null
  })
  const said = answer?.status === 200 ? repeated(answer.body) : null
  if (said !== challenge) throw new NotAllowed('that address did not repeat the word we sent. It must answer 200 with {"challenge": "..."}')
}
function repeated(body: string): unknown {
  try {
    return (JSON.parse(body) as { challenge?: unknown }).challenge
  } catch {
    return null
  }
}

/** Sends everything that is due. A message may arrive twice after a crash, always with the same number. */
export async function sendDue(store: Store, key: KeyObject, o: Allow = {}): Promise<number> {
  const due = await store.alerts.due(AT_ONCE)
  await Promise.all(
    due.map(async (d: Delivery) => {
      const body = JSON.stringify(d.body)
      const problem = await post(d.url, signedHeaders(d.id, body, key), body, o).then(
        a => (a.status >= 200 && a.status < 300 ? null : `it answered ${a.status}`),
        (error: Error) => error.message.slice(0, 200),
      )
      if (!problem) return store.alerts.sent(d.id)
      await store.alerts.failed(d.id, problem, RETRY_AFTER[d.attempts - 1] ?? null)
    }),
  )
  return due.length
}
