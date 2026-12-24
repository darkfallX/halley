/**
 * Drill: stop the worker dead at random moments, and cut its line to the internet, while dollars are travelling. Then
 * hold our books against Stellar's own: every payment must be in them, and no step may ever be paid twice.
 * It starts a server of its own in this folder, so use a copy, never the folder of a running server.
 * Run: node apps/cli/src/trouble-drill.ts [--kills 6] [--cuts 20,90] [--laps 3] [--out docs/trouble.json]
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { openStore } from '@orbit/db'
import { FINISHED, Halley, type RunState } from '@orbit/sdk'
import { TESTNET } from '@orbit/stellar'

const { values } = parseArgs({
  options: {
    kills: { type: 'string', default: '6' },
    cuts: { type: 'string', default: '20,90' },
    laps: { type: 'string', default: '3' },
    port: { type: 'string', default: '8790' },
    out: { type: 'string' },
  },
})
const [CUT, laps] = [resolve('.data/line-is-cut'), Number(values.laps)]
const url = `http://127.0.0.1:${values.port}`
const halley = new Halley(url)

let server: ChildProcess | null = null
/** Seconds until it says that it is ready for the next dollar. */
async function start(): Promise<number> {
  const began = Date.now()
  server = spawn(process.execPath, ['--import', './apps/cli/src/cut.ts', 'apps/api/src/main.ts'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, CUT, PORT: values.port, LAP_EVERY_MINUTES: '0', WATCH_EVERY_SECONDS: '0', BACKUP_EVERY_HOURS: '0' },
  })
  while (Date.now() - began < 600_000) {
    if (server.exitCode !== null) throw new Error('the server did not start')
    if ((await fetch(`${url}/v1/ready`).catch(() => null))?.ok) return (Date.now() - began) / 1_000
    await sleep(300)
  }
  throw new Error('the server was not ready within ten minutes')
}
/** No goodbye: the program is gone from one moment to the next. */
async function kill() {
  const gone = new Promise(done => server!.once('exit', done))
  server!.kill('SIGKILL')
  await gone
}
/** Waits until the next dollars can leave at once, so that the trouble meets them on their way. Each time as a new visitor. */
async function send(many = laps) {
  for (const until = Date.now() + 300_000; (await halley.status()).readyAccounts < Math.min(many, 3); await sleep(500))
    if (Date.now() > until) throw new Error('no accounts were made ready')
  const visitor = new Halley(url)
  return (await Promise.all(Array.from({ length: many }, () => visitor.startLap('1')))).map(r => r.id)
}
async function finished(ids: string[]): Promise<RunState[]> {
  for (const until = Date.now() + 600_000; Date.now() < until; await sleep(1_000)) {
    const states = await Promise.all(ids.map(async id => (await halley.run(id)).state)).catch(() => [])
    if (states.length && states.every(s => FINISHED.includes(s))) return states
  }
  throw new Error('some laps never ended')
}
const count = (states: string[]) => Object.fromEntries([...new Set(states)].map(s => [s, states.filter(x => x === s).length]))

const ids: string[] = []
const rounds: object[] = []
await rm(CUT, { force: true })
if (!existsSync('apps/api/src/main.ts')) throw new Error('run this from the main folder')
// Whatever goes wrong here, its server must not be left running.
process.on('exit', () => server?.kill('SIGKILL'))
await start()
for (let n = 1; n <= Number(values.kills); n++) {
  const mine = await send()
  ids.push(...mine)
  const after = 1 + Math.random() * 24
  await sleep(after * 1_000)
  await kill()
  const ready = await start()
  const ended = count(await finished(mine))
  rounds.push({ trouble: `stopped dead after ${after.toFixed(1)} s`, readyAgainAfter: ready, laps: ended })
  console.log(`stopped dead after ${after.toFixed(1)} s. Ready again in ${ready.toFixed(1)} s.`, ended)
}
for (const seconds of values.cuts.split(',').filter(Boolean).map(Number)) {
  const mine = await send()
  ids.push(...mine)
  await sleep(8_000)
  await writeFile(CUT, '')
  await sleep(seconds * 1_000)
  await rm(CUT)
  const ended = count(await finished(mine))
  // Then one more dollar, to see that it needs nobody's help.
  const next = await send(1)
  ids.push(...next)
  const [again] = await finished(next)
  rounds.push({ trouble: `no internet for ${seconds} s`, laps: ended, nextLap: again })
  console.log(`no internet for ${seconds} s.`, ended, `The next dollar: ${again}`)
}
await kill()

const store = await openStore('.data/db')
const attempts = (
  await store.db.query<{ run_id: string; seq: number; tx_hash: string; source_account: string; outcome: string }>(
    'select run_id, seq, tx_hash, source_account, outcome from attempts where run_id = any($1)',
    [ids],
  )
).rows
await store.close()
const ask = async (path: string) => {
  for (let tries = 1; ; tries++) {
    const answer = await fetch(TESTNET.horizon + path).catch(() => null)
    if (answer?.ok) return (await answer.json()) as Record<string, never>
    if (answer?.status === 404) return null
    if (tries === 6) throw new Error(`Horizon did not answer: ${path}`)
    await sleep(2_000 * tries)
  }
}
const books = new Map(attempts.map(a => [a.tx_hash, a]))
const wrong: string[] = []
// Ours against Stellar's.
for (const a of attempts) {
  const real = (await ask(`/transactions/${a.tx_hash}`)) as { successful: boolean } | null
  const says = real ? (real.successful ? 'success' : 'failed') : 'expired'
  if (says !== a.outcome) wrong.push(`we say ${a.outcome}, and Stellar says ${says}: ${a.tx_hash}`)
}
// Stellar's against ours: everything these accounts ever asked a contract to do.
let onStellar = 0
for (const account of new Set(attempts.map(a => a.source_account))) {
  const { _embedded } = (await ask(`/accounts/${account}/operations?limit=200&include_failed=true`)) as unknown as {
    _embedded: { records: { type: string; source_account: string; transaction_hash: string }[] }
  }
  for (const o of _embedded.records) {
    if (o.type !== 'invoke_host_function' || o.source_account !== account) continue
    onStellar++
    // An account can be used again for a later lap, but never outside this drill.
    if (!books.has(o.transaction_hash)) wrong.push(`Stellar has a payment that we do not know: ${o.transaction_hash}`)
  }
}
const paid = attempts.filter(a => a.outcome === 'success').map(a => `${a.run_id} step ${a.seq}`)
for (const step of new Set(paid)) if (paid.filter(p => p === step).length > 1) wrong.push(`paid twice: ${step}`)
for (const a of attempts) if (a.outcome === 'pending') wrong.push(`never found out: ${a.tx_hash}`)

const report = {
  at: new Date().toISOString(),
  laps: ids.length,
  rounds,
  transactions: { inOurBooks: attempts.length, onStellar, ...count(attempts.map(a => a.outcome)) },
  wrong,
}
console.log(`\n${ids.length} dollars sent. ${attempts.length} transactions in our books, ${onStellar} on Stellar.`)
console.log(
  wrong.length
    ? `${wrong.length} thing(s) wrong:\n${wrong.join('\n')}`
    : 'Every payment is in our books, each has the result that Stellar gives, and no step was paid twice.',
)
if (values.out) await writeFile(values.out, JSON.stringify(report, null, 2) + '\n')
process.exitCode = wrong.length ? 1 : 0
