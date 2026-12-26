import { createServer } from 'node:http'
import type { Manifest } from '@orbit/routes'
import { type Halley, readAlert } from '@orbit/sdk'

/** A small receiver, so that you can hear alerts on your own computer. It also shows how to check them. */
export async function listen(halley: Halley, manifest: Manifest, network: string | undefined) {
  const seen = new Set<string>()
  const server = createServer(async (request, answer) => {
    try {
      let body = ''
      for await (const chunk of request) if ((body += chunk).length > 100_000) throw new Error('too long')
      const { id, message } = await readAlert(request.headers, body, manifest.evidenceKey)
      answer.end(message.type === 'hello' ? JSON.stringify({ challenge: message.challenge }) : 'thank you')
      if (message.type === 'hello' || seen.has(id)) return
      seen.add(id)
      console.log(
        `${new Date().toISOString().slice(11, 19)}  ${message.what.toUpperCase().padEnd(12)} ${message.incident.title}  (${message.incident.key}, signature checked)`,
      )
      if (message.incident.detail.outcome) console.log(`          ${message.incident.detail.outcome}`)
    } catch (error) {
      answer.writeHead(400).end()
      console.log(`Ignored a message: ${(error as Error).message}`)
    }
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
  const mine = await halley.subscribe(url, network as 'testnet' | undefined).catch(error => {
    server.close()
    throw new Error(`${(error as Error).message}. To hear alerts on this computer, start the server with LOCAL_ALERTS=1`)
  })
  for (const i of await halley.incidents({ open: true })) console.log(`Already going on: ${i.title}  (${i.key})`)
  console.log('Listening. Press Ctrl+C to stop.')
  process.once(
    'SIGINT',
    () =>
      void halley
        .unsubscribe(mine)
        .catch(() => {})
        .finally(() => process.exit(0)),
  )
}

/** What began it, or the newest "no" when that was not kept. */
type Why = { why?: string | null; stoppedAt?: string | null; observation?: string }
export async function incidents(halley: Halley) {
  const all = await halley.openFirst()
  for (const i of all) {
    const { first, ...last } = i.detail as Why & { first?: Why | null }
    const { why, stoppedAt, observation } = first ?? last
    const open = ['unknown', 'stale'].includes(String(i.detail.now)) ? 'CANNOT TELL NOW' : 'STILL GOING'
    const minutes = i.ended && Math.max(1, Math.round((Date.parse(i.ended) - Date.parse(i.started)) / 60_000))
    console.log(
      `${i.started.slice(0, 16).replace('T', ' ')}  ${(minutes ? `${i.detail.limit ? 'closed' : 'over'} after ${minutes} min` : open).padEnd(18)} ${i.network.padEnd(8)} ${i.title}`,
    )
    if (why) console.log(`${' '.repeat(18)}${why}${stoppedAt ? `, at ${stoppedAt}` : ''}${observation ? `. Look ${observation}` : ''}`)
    if (i.detail.outcome) console.log(`${' '.repeat(18)}${i.detail.outcome}`)
  }
  if (!all.length) console.log('Nothing has gone wrong yet.')
}

export async function routes(halley: Halley) {
  for (const r of await halley.routes())
    console.log(
      `${r.route}  ${r.name.padEnd(42)} ${`${r.completed} of ${r.tried}`.padStart(8)} completed  ${r.seconds === null ? '' : `usually ${r.seconds}s`}`,
    )
}
