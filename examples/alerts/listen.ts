/** Hears Halley's alerts and says what stopped, and where. It needs nothing but Node.
 *  Run: KEY=<evidenceKey from /v1/addresses> node examples/alerts/listen.ts, and give Halley the address where it can be reached. */
import { createPublicKey, verify } from 'node:crypto'
import { createServer } from 'node:http'

type Headers = Record<string, string | string[] | undefined>
type Incident = { title: string; key: string; detail: { stoppedAt?: string | null; why?: string | null; outcome?: string } }
type Message = { type: 'hello'; challenge: string } | { type: 'alert'; what: 'started' | 'still going' | 'over'; incident: Incident }

/** Gives the message back only if Halley signed it, and not long ago. One that we had already gives nothing. */
export function receiver(key: string, seen = new Set<string>()) {
  const publicKey = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' })
  return (headers: Headers, body: string, now = Date.now()): Message | null => {
    const [id, at, signature] = ['halley-id', 'halley-time', 'halley-signature'].map(name => String(headers[name] ?? ''))
    // The number and the time are signed too, so an old message cannot be sent again as a new one.
    if (!verify(null, Buffer.from(`halley-alert.${id}.${at}.${body}`), publicKey, Buffer.from(signature!, 'base64')))
      throw new Error('Halley did not sign this')
    if (!(Math.abs(now / 1_000 - Number(at)) <= 300)) throw new Error('this is too old')
    if (seen.has(id!)) return null
    seen.add(id!)
    return JSON.parse(body) as Message
  }
}
export function inWords({ what, incident: { title, detail } }: Message & { type: 'alert' }) {
  // An alert can also end without getting better. Then `outcome` says so.
  const more = what === 'over' ? detail.outcome : detail.why && `${detail.stoppedAt ? `${detail.stoppedAt}: ` : ''}${detail.why}`
  return `${what.toUpperCase()}: ${title}${more ? ` (${more})` : ''}`
}

if (import.meta.main) {
  const read = receiver(process.env.KEY ?? '')
  createServer(async (request, answer) => {
    try {
      let body = ''
      for await (const part of request) if ((body += part).length > 100_000) throw new Error('this is too long')
      const message = read(request.headers, body)
      // The first message asks us to repeat a word, which shows that this address is ours. A message we had already gets a
      // "thank you" as well, or Halley would send it again and again.
      answer.end(message?.type === 'hello' ? JSON.stringify({ challenge: message.challenge }) : 'thank you')
      if (message?.type === 'alert') console.log(inWords(message))
    } catch (error) {
      answer.writeHead(400).end()
      console.log(`Ignored a message: ${(error as Error).message}`)
    }
  }).listen(Number(process.env.PORT ?? 8788), () => console.log('Listening'))
}
