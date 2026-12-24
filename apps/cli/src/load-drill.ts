/**
 * Drill: many visitors at once, on a server of ours on this same computer. Never point it at a public one.
 * Start a copy with its own database: TRUST_PROXY=1 PORT=8799 pnpm start
 * Then: node apps/cli/src/load-drill.ts --server http://127.0.0.1:8799 [--viewers 200] [--laps 30] [--seconds 60]
 */
import { parseArgs } from 'node:util'
import { FINISHED, type RunState } from '@orbit/sdk'

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'http://127.0.0.1:8799' },
    viewers: { type: 'string', default: '200' },
    laps: { type: 'string', default: '30' },
    seconds: { type: 'string', default: '60' },
  },
})
const server = values.server
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(server).hostname))
  throw new Error('this drill only runs against a server on this computer')
const [viewers, laps, seconds] = [Number(values.viewers), Number(values.laps), Number(values.seconds)]

const taken = new Map<string, number[]>()
const odd = new Map<string, number>()
/** Each visitor says it comes from its own address, which a server with TRUST_PROXY=1 believes. */
const from = (n: number) => ({ 'x-forwarded-for': `10.0.${n >> 8}.${n & 255}` })
async function ask(what: string, path: string, n: number, init: RequestInit = {}) {
  const began = performance.now()
  const answer = await fetch(server + path, { ...init, headers: { ...from(n), ...(init.headers as Record<string, string>) } }).catch(
    (error: Error) => error,
  )
  const body = answer instanceof Error ? '' : await answer.text()
  if (!taken.has(what)) taken.set(what, [])
  taken.get(what)!.push(performance.now() - began)
  if (answer instanceof Error || answer.status >= 400) {
    const why = `${what}: ${answer instanceof Error ? answer.message : `${answer.status} ${/"code":"(\w+)"/.exec(body)?.[1] ?? ''}`}`
    odd.set(why, (odd.get(why) ?? 0) + 1)
  }
  return body
}
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

const page = await (await fetch(server, { headers: { accept: 'text/html' } })).text()
const files = [...page.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]!)
const until = Date.now() + seconds * 1_000
console.log(`${viewers} people looking and ${laps} people sending a dollar, for ${seconds} seconds, at ${server}`)

/** Opens the page as a browser does, then asks for news every five seconds. */
async function looker(n: number) {
  await wait(Math.random() * 10_000)
  await Promise.all([
    ask('the page', '/', n),
    ...files.map(f => ask('its files', f, n)),
    ask('status', '/v1/status', n),
    ask('routes', '/v1/routes', n),
    ask('mirror', '/v1/mirror', n),
  ])
  while (Date.now() < until) {
    await wait(5_000)
    await ask('status', '/v1/status', n)
  }
}

const ended = new Map<string, number>()
const count = (what: string) => ended.set(what, (ended.get(what) ?? 0) + 1)
const lapTimes: number[] = []
/** Starts a lap, tries again later when the queue is full, as the page asks people to, and watches it to the end. */
async function sender(n: number) {
  await wait(Math.random() * 5_000)
  const { token } = JSON.parse(await ask('a pass', '/v1/sessions', n, { method: 'POST' })) as { token: string }
  const began = performance.now()
  let id = ''
  while (!id) {
    const body = await ask('sending', '/v1/runs', n, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': `load-drill-${n}`, 'content-type': 'application/json' },
      body: '{"route":"R01"}',
    })
    id = (JSON.parse(body) as { id?: string }).id ?? ''
    if (!id && performance.now() - began > 900_000) return count('never got a place')
    if (!id) await wait(5_000)
  }
  // The live page ends by itself when the lap does. This is kept out of the table, because it lasts as long as the lap.
  await (await fetch(`${server}/v1/runs/${id}/events`, { headers: from(n) })).text()
  const { state } = JSON.parse(await ask('the result', `/v1/runs/${id}`, n)) as { state: RunState }
  if (!FINISHED.includes(state)) return count('lost sight of it')
  if (state === 'COMPLETED') lapTimes.push((performance.now() - began) / 1_000)
  count(state === 'COMPLETED' ? 'home' : state)
}

await Promise.all([
  ...Array.from({ length: viewers }, (_, n) => looker(n)),
  ...Array.from({ length: laps }, (_, n) => sender(viewers + n).catch(error => count(String(error)))),
])

const at = (all: number[], share: number) => all.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(share * all.length) - 1)]!
console.table(
  Object.fromEntries(
    [...taken].map(([what, all]) => [
      what,
      {
        asked: all.length,
        'half within (ms)': Math.round(at(all, 0.5)),
        '95% within (ms)': Math.round(at(all, 0.95)),
        'worst (ms)': Math.round(at(all, 1)),
      },
    ]),
  ),
)
console.log('Refused or failed:', odd.size ? Object.fromEntries(odd) : 'nothing')
console.log('Dollars sent:', Object.fromEntries(ended))
if (lapTimes.length)
  console.log(
    `From asking to home, waiting included: half within ${at(lapTimes, 0.5).toFixed(0)} s, 95% within ${at(lapTimes, 0.95).toFixed(0)} s, worst ${at(lapTimes, 1).toFixed(0)} s`,
  )
