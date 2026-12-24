import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Conflict, openStore } from '@orbit/db'
import { ReadOnlyNetwork, type Watch, confirm, follow, observe } from '@orbit/mirror'
import { recover } from '@orbit/routes'
import type { PaperState } from '@orbit/sdk'
import { address, call, i128 } from '@orbit/stellar'
import { UNIT, plain, units } from './bench.ts'
import type { Scenario } from './index.ts'

/** The Blend trip needs only the dollar's price, so one missing euro price cannot be mistaken for the fault we are testing. */
const ROUTES = ['R04']

export const lostConnection: Scenario = {
  id: 'lost-connection',
  title: 'Halley loses its own connection',
  fault: 'The first provider goes silent, then every one of them does',
  expect:
    'It switches to the backup without counting anything twice. With no provider left it says it cannot tell, and never that a market is broken',
  touches: 'Only our own connection. The real network is read and nothing is sent to it',
  seconds: 60,
  limits: ['The connection is cut inside our program, not at the provider.'],
  async run(b) {
    const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
    const cut = new Set<string>()
    const network = new ReadOnlyNetwork(watch, (async (url: string, init?: RequestInit) => {
      if (cut.has(new URL(url).host)) throw new Error('connection cut by the experiment')
      return fetch(url, init)
    }) as typeof fetch)
    const store = await openStore()
    const states: PaperState[] = []
    const look = async () => {
      const seen = await observe(network, ROUTES)
      states.push(seen.laps[0]?.state ?? 'unknown')
      return seen
    }
    try {
      const calm = await look()
      if (!calm.provider || calm.laps.every(l => l.state === 'unknown'))
        throw new Error(
          `the real network could not be read before anything was cut, so there is nothing to compare: ${[...calm.problems, ...calm.laps.flatMap(l => l.why ?? [])].join('; ')}`,
        )
      const [first, second] = watch.rpc.map(url => new URL(url).host)
      b.say('control', 'see', `Reading the real network through ${calm.provider}`)
      const main = (await network.provider()).provider
      const batch = await follow(network, main, null)
      await store.saveEvents('mainnet', batch.events, batch.nextLedger, batch.gap)
      const saved = (await store.watchSummary('mainnet')).events
      b.outcome.control = `Read through ${calm.provider}, with ${saved} contract events saved`

      cut.add(calm.provider)
      b.say('lab', 'fault', `${calm.provider} goes silent`)
      const backup = await look()
      b.say('halley', 'see', `Switched to ${backup.provider}`)
      b.check('halley', 'switched to', calm.provider === first ? second : first, backup.provider, 'our program')
      b.check(
        'halley',
        'it still gets answers about every lap',
        true,
        backup.laps.length === calm.laps.length && backup.laps.every(l => l.state !== 'unknown'),
        'our program',
      )
      const { provider } = await network.provider()
      // The same hour of events again, now from the other provider.
      const again = await follow(network, provider, null)
      const known = new Set(batch.events.map(e => e.id))
      const repeats = again.events.filter(e => known.has(e.id)).length
      await store.saveEvents('mainnet', again.events, again.nextLedger, again.gap)
      b.say('halley', 'see', `The backup sent ${repeats} events we already had, and ${again.events.length - repeats} we did not`)
      b.check('halley', 'the backup repeated events we had', true, repeats > 0, 'our program')
      b.check(
        'halley',
        'events saved, each counted once',
        saved + again.events.length - repeats,
        (await store.watchSummary('mainnet')).events,
        'our program',
      )

      for (const url of watch.rpc) cut.add(new URL(url).host)
      b.say('lab', 'fault', 'Every provider goes silent')
      for (let i = 0; i < 3; i++) await look()
      const blind = await observe(network, ROUTES)
      b.say('halley', 'see', `Says: ${blind.problems[0]?.slice(0, 160)}`)
      b.check(
        'halley',
        'with no provider, laps called broken',
        0,
        blind.laps.filter(l => l.state === 'unavailable' || l.state === 'unsafe_under_policy').length,
        'our program',
      )
      b.check('halley', 'after three looks at nothing, its verdict', 'unknown', confirm(states.slice(-3)), 'our program')

      cut.clear()
      b.say('lab', 'restore', 'The connection is back')
      const well = await look()
      b.check('halley', 'reading again through', calm.provider, well.provider, 'our program')
      b.outcome.halley = `Used ${backup.provider}, counted nothing twice, then said it could not tell. Nothing was called broken`
    } finally {
      await store.close()
    }
  },
}

/** An ordinary crash would leave an error message behind. Being killed leaves nothing. */
type Ended = { killed: boolean; hash: string }
type Job = { provider: string; secret: string; to: string; token: string; atoms: string; folder: string; die: 'never' | 'signed' | 'sent' }
/** Runs a real worker in its own process. It is killed at the moment asked for, with no chance to tidy up. */
function worker(job: Job): Promise<Ended> {
  return new Promise((done, fail) => {
    // The key goes in through a pipe, so it never shows up in the list of running programs.
    const child = spawn(process.execPath, ['--no-warnings', fileURLToPath(new URL('./doomed-worker.ts', import.meta.url))], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let [out, err] = ['', '']
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (err += chunk))
    child.on('error', fail)
    const timer = setTimeout(() => child.kill('SIGKILL'), 180_000)
    child.on('close', code => {
      clearTimeout(timer)
      const hash = /^hash ([0-9a-f]{64})$/m.exec(out)?.[1] ?? null
      if (!hash) return fail(new Error(`the worker never got as far as signing: ${/^.*Error: .*$/m.exec(err)?.[0] ?? err.slice(0, 300)}`))
      if (err || code === 3) return fail(new Error(`the worker broke: ${err.slice(-300) || 'its payment did not go through'}`))
      done({ killed: code !== 0, hash })
    })
    child.stdin.end(JSON.stringify(job))
  })
}

export const killedWorker: Scenario = {
  id: 'killed-worker',
  title: 'Halley is killed in the middle of a payment',
  fault: 'Its process is killed twice: once after sending a payment, and once after signing one but before sending it',
  expect: 'It finds the sent payment by its fingerprint and never pays again. The unsent one runs out, and only then is it paid',
  touches: 'Its own test accounts, and a database folder that is deleted afterwards',
  seconds: 290,
  limits: ['The process really is killed. The machine under it is not.'],
  async run(b) {
    const folder = await mkdtemp(join(tmpdir(), 'halley-killed-'))
    const [control, careless, halley, unsent] = await Promise.all([
      b.account('the control account', { usd: 5n * UNIT }),
      b.account('the careless account', { usd: 5n * UNIT }),
      b.account("Halley's account", { usd: 5n * UNIT }),
      b.account("Halley's second account", { usd: 5n * UNIT }),
    ])
    const shop = {
      control: await b.account('shop 1'),
      careless: await b.account('shop 2'),
      halley: await b.account('shop 3'),
      unsent: await b.account('shop 4'),
    }
    const received = async (who: keyof typeof shop) => units((await b.holds(shop[who].publicKey())).usd)
    const job = (who: typeof control, to: keyof typeof shop, die: Job['die']) =>
      worker({
        provider: String(b.chain.server.serverURL),
        secret: who.secret(),
        to: shop[to].publicKey(),
        token: b.usd,
        atoms: `${UNIT}`,
        folder,
        die,
      })
    const landed = (hash: string) => b.chain.settle(hash, Math.floor(Date.now() / 1000) + 60)
    try {
      const calm = await job(control, 'control', 'never')
      await landed(calm.hash)
      b.say('control', 'act', 'Paid 1 and finished normally', calm.hash)
      b.check('control', 'the shop received', units(UNIT), await received('control'), 'settled', calm.hash)
      b.outcome.control = 'Paid 1, the shop received 1'

      const forgot = await job(careless, 'careless', 'sent')
      b.say('careless', 'fault', 'Killed just after sending a payment of 1')
      await landed(forgot.hash)
      const again = await b.chain.send(
        careless,
        call(b.usd, 'transfer', address(careless.publicKey()), address(shop.careless.publicKey()), i128(UNIT)),
      )
      b.say('careless', 'act', 'Started again with no memory of it, and paid again', again.hash)
      b.check('careless', 'the shop received', units(2n * UNIT), await received('careless'), 'read')
      b.outcome.careless = 'Wanted to pay 1, paid 2'

      const sent = await job(halley, 'halley', 'sent')
      b.say('halley', 'fault', 'Killed just after sending a payment of 1', sent.hash)
      b.check('halley', 'the process really was killed', true, sent.killed, 'our program')
      const signed = await job(unsent, 'unsent', 'signed')
      b.say('halley', 'fault', 'Killed again, after signing another payment of 1 and before sending it')
      b.check('halley', 'the second process really was killed', true, signed.killed, 'our program')

      const store = await openStore(folder)
      try {
        const waiting = await store.openAttempts('testnet')
        b.check(
          'halley',
          'payments whose result it does not know yet',
          plain([careless, halley, unsent].map(() => 'pending')),
          plain(waiting.map(() => 'pending')),
          'our program',
        )
        const found = await recover(store, b.chain)
        const outcome = (hash: string) => found.find(f => f.hash === hash)
        b.say('halley', 'see', 'Started again and looked up both payments by their fingerprints. It sent nothing')
        b.check('halley', 'the sent payment was found', 'success', outcome(sent.hash)?.outcome, 'settled', sent.hash)
        b.check('halley', 'the unsent payment', 'expired', outcome(signed.hash)?.outcome, 'our program')

        const { run } = outcome(sent.hash)!
        const lease = (await store.lease(halley.publicKey(), run, 60))!
        const second = await store
          .recordAttempt(run, 0, { network: 'testnet', hash: '0'.repeat(64), source: halley.publicKey(), generation: lease, validUntil: 0 })
          .then(
            () => 'allowed',
            error => (error instanceof Conflict ? error.message : Promise.reject(error)),
          )
        b.check(
          'halley',
          'trying to pay a second time for the same step',
          'this step already has a transaction that may have landed',
          second,
          'our program',
        )
        b.check('halley', 'the shop received', units(UNIT), await received('halley'), 'read')
        b.check('halley', 'the other shop received nothing', units(0n), await received('unsent'), 'read')
      } finally {
        await store.close()
      }
      const late = await job(unsent, 'unsent', 'never')
      await landed(late.hash)
      b.say(
        'halley',
        'restore',
        "The unsent payment can never land now, and the dead worker's hold on the account has run out, so it is safe to pay again",
        late.hash,
      )
      b.check('halley', 'the other shop received, once', units(UNIT), await received('unsent'), 'settled', late.hash)
      b.outcome.halley = 'Both shops received exactly 1'
    } finally {
      // Windows can hold on to a killed program's files for a moment.
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
    }
  },
}
