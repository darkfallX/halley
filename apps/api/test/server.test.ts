import { generateKeyPairSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '@orbit/db'
import { Halley, type RunEvent, readAlert } from '@orbit/sdk'
import { sendDue } from '@orbit/alerts'
import { verifyBundle } from '@orbit/evidence'
import { publicKeyOf } from '@orbit/keys'
import { NoAnswer } from '@orbit/market'
import { AskedTooMuch, NoSuchAccount } from '@orbit/mirror'
import { type LapReport, type Manifest, labCapacity, sealLap } from '@orbit/routes'
import { PUBLIC_LAP, buildServer, visitorOf } from '../src/server.ts'

const evidence = generateKeyPairSync('ed25519')
let store: Store
let app: FastifyInstance
let lab: Manifest | null = null
let woken = 0
let measured = 0
const measure: NonNullable<Parameters<typeof buildServer>[0]['measure']> = async (network, from, to, question) => {
  measured++
  if (network === 'mainnet') throw new NoAnswer('offline')
  return labCapacity(from, to, question)
}
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(async () => {
  await store.db.exec(
    'truncate rounds, deliveries, seen_alerts, subscriptions, alerts, crossings, stamps, runs, steps, attempts, events, outbox, leases, sessions, observations, capacity_reports, experiments',
  )
  store.forget('runs', 'looks')
  woken = measured = 0
  lab = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
  app = await buildServer({
    store,
    addresses: () => lab,
    settingUp: () => (lab ? null : { done: 3, of: 38, problem: null }),
    wake: () => woken++,
    readyAccounts: () => 0,
    everyMinutes: 5,
    watchSeconds: 60,
    measure,
    alerts: { key: evidence.privateKey, allow: { local: true } },
    limits: {
      subscriptionsPerHour: 6,
      questionsPerHour: 12,
      freshAnswersPerHour: 3,
      lapsPerSession: 2,
      sessionsPerHour: 3,
      waiting: 3,
      experimentsWaiting: 2,
      plansWaiting: 2,
      streamsPerVisitor: 2,
      statusMs: 0,
      mirrorMs: 0,
      routesMs: 0,
    },
  })
})
afterEach(() => app.close())

const session = async () => (await app.inject({ method: 'POST', url: '/v1/sessions' })).json().token as string
const start = (token: string, key: string, body: object = { route: 'R01' }) =>
  app.inject({ method: 'POST', url: '/v1/runs', headers: { authorization: `Bearer ${token}`, 'idempotency-key': key }, payload: body })
const steps = ['out', 'home', 'refusal']
const publicLap = (id: string, key: string) =>
  store.createRun(id, { network: 'testnet', actor: PUBLIC_LAP, idempotencyKey: key, route: 'R01', params: { atoms: '10000000' }, steps })
const finish = async (id: string, to: 'COMPLETED' | 'PARTIAL', report: object | null) => {
  for (const state of ['VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING', to] as const) await store.moveRun(id, state)
  if (report) await store.saveResult(id, report, { 'manifest.json': '{}' })
}

it('gives the page to anyone who follows a link, and tells the rest that there is nothing', async () => {
  // The page as it is written, before it is built.
  const site = await buildServer({
    store,
    addresses: () => lab,
    wake: () => woken++,
    readyAccounts: () => 0,
    everyMinutes: 5,
    site: 'apps/web',
  })
  const get = (url: string, headers = {}, method: 'GET' | 'HEAD' | 'POST' = 'GET') => site.inject({ method, url, headers })
  const browser = { accept: 'text/html,*/*;q=0.8' }
  for (const url of ['/', '/fly', '/receipt/22f138bb-2444-4050-910c-be0ca02f293c', '/size?from=USDC'])
    for (const headers of [browser, {}, { accept: '*/*' }]) {
      const page = await get(url, headers)
      expect(page.statusCode, url).toBe(200)
      expect(page.headers['content-type']).toContain('text/html')
      expect(page.headers['content-security-policy']).toContain("default-src 'self'")
      expect(page.body).toContain('<div id="root"></div>')
    }
  expect((await get('/receipt/x', {}, 'HEAD')).statusCode).toBe(200)
  const lost = await get('/nowhere', browser)
  expect(lost.statusCode).toBe(404)
  expect(lost.headers['content-type']).toContain('text/html')
  for (const [url, headers] of [
    ['/nowhere', {}],
    ['/v1/nowhere', browser],
    ['/v1/receipt/x', {}],
  ] as const)
    expect((await get(url, headers)).json(), url).toMatchObject({ code: 'NOT_FOUND' })
  expect((await get('/fly', {}, 'POST')).statusCode).toBe(404)
  await site.close()
})
it('a double click starts one lap and costs one lap', async () => {
  const token = await session()
  const both = await Promise.all([start(token, 'same-key-1'), start(token, 'same-key-1')])
  expect(both.map(r => r.statusCode).sort()).toEqual([200, 202])
  expect(new Set(both.map(r => r.json().id)).size).toBe(1)
  expect((await store.session(token))!.runs_left).toBe(1)
  expect((await start(token, 'same-key-1', { route: 'R01', amount: '2' })).statusCode).toBe(409)
  expect(woken).toBeGreaterThan(0)
})

it('refuses strangers, bad input and more laps than allowed', async () => {
  expect((await start('nonsense', 'key-00001')).statusCode).toBe(401)
  const token = await session()
  for (const amount of ['0', '0.0001', '1001', '-1', '1e3', '01', '1.00000001', 5, null])
    expect((await start(token, 'key-00002', { route: 'R01', amount })).statusCode, String(amount)).toBe(400)
  expect((await start(token, 'key-00002', { route: 'R01', destination: 'GABC' })).statusCode).toBe(400)
  expect((await start(token, 'key-00002', { route: 'R99' })).statusCode).toBe(400)
  expect((await start(token, 'short')).statusCode).toBe(400)
  expect((await store.session(token))!.runs_left).toBe(2) // none of that cost anything
  await start(token, 'key-00003')
  await start(token, 'key-00004')
  expect((await start(token, 'key-00005')).json().code).toBe('SESSION_USED_UP')
  expect(await store.runsWaiting(['R01'])).toBe(2)
})

it('limits sessions per visitor and the length of the queue', async () => {
  const [a, b] = [await session(), await session()]
  await session()
  expect((await app.inject({ method: 'POST', url: '/v1/sessions' })).statusCode).toBe(429)
  for (const [token, key] of [
    [a, 'key-00001'],
    [a, 'key-00002'],
    [b, 'key-00003'],
  ] as const)
    expect((await start(token, key)).statusCode).toBe(202)
  expect((await start(b, 'key-00004')).statusCode).toBe(503)
})

it('an expired session stops working', async () => {
  const token = await session()
  await store.db.exec(`update sessions set expires_at = now() - interval '1 second'`)
  expect((await start(token, 'key-00001')).statusCode).toBe(401)
})

it('streams live events in order, and continues after a reconnect without gaps or repeats', async () => {
  const base = await app.listen({ port: 0, host: '127.0.0.1' })
  const halley = new Halley(base)
  const { id } = await halley.startLap()
  const seen: RunEvent[] = []
  const watching = (async () => {
    for await (const event of halley.watch(id)) seen.push(event)
  })()
  await finish(id, 'COMPLETED', null)
  await watching
  expect(seen.map(e => e.seq)).toEqual([0, 1, 2, 3, 4, 5, 6])
  expect(seen.at(-1)!.body.to).toBe('COMPLETED')
  const rest: number[] = []
  for await (const event of halley.watch(id, 4)) rest.push(event.seq)
  expect(rest).toEqual([5, 6])
  await expect(halley.watch('00000000-0000-4000-8000-000000000000').next()).rejects.toMatchObject({ status: 404 })
})

it('also tells what happened after a lap had ended', async () => {
  const halley = new Halley(await app.listen({ port: 0, host: '127.0.0.1' }))
  const { id } = await halley.startLap()
  await finish(id, 'PARTIAL', null)
  await store.note(id, 'lap.home', { hash: 'a late trade' })
  const seen: string[] = []
  for await (const event of halley.watch(id)) seen.push(event.kind)
  expect(seen.at(-1)).toBe('lap.home')
})

it('shows every time that a lap asked for its price, live and in a receipt that holds after it is packed away', async () => {
  const halley = new Halley(await app.listen({ port: 0, host: '127.0.0.1' }))
  const { id } = await halley.startLap()
  for (const to of ['VALIDATING', 'PLANNED', 'READY', 'RUNNING'] as const) await store.moveRun(id, to)
  // Our own prices had become too old by the time our guard was asked, so the pool was asked again.
  const way = ['OBSERVED', 'QUOTED', 'OBSERVED', 'QUOTED', 'REJECTED_PREFLIGHT'] as const
  for (const to of way) await store.moveStep(id, 0, to)
  for (const to of ['RECONCILING', 'FAILED'] as const) await store.moveRun(id, to)
  const report = { runId: id, state: 'FAILED', legs: [], refusal: null, accounting: {} } as unknown as LapReport
  await store.saveResult(id, report, sealLap(lab!, report, await store.events(id), evidence.privateKey))

  const asked = (events: RunEvent[]) => events.filter(e => e.kind === 'step.state').map(e => e.body.to)
  const live: RunEvent[] = []
  for await (const event of halley.watch(id)) live.push(event)
  expect(asked(live)).toEqual(way)
  const receipt = await halley.receipt(id)
  expect(new Set(Object.values(verifyBundle(receipt, publicKeyOf(evidence.privateKey))))).toEqual(new Set(['verified']))
  const lines = receipt['events.ndjson']!.split('\n')
  expect(asked(lines.map(line => JSON.parse(line) as RunEvent))).toEqual(way)

  await store.tidy(new Date(Date.now() + 2 * 86_400_000))
  expect((await store.db.query('select 1 from events where run_id = $1', [id])).rows).toEqual([])
  expect(await halley.receipt(id)).toEqual(receipt)
  expect(asked(await store.events(id))).toEqual(way)
})

it('keeps only so many live pages open for one visitor, and frees the place when one closes', async () => {
  const base = await app.listen({ port: 0, host: '127.0.0.1' })
  const { id } = (await start(await session(), 'key-00001')).json()
  const [one, two, three] = [new AbortController(), new AbortController(), new AbortController()]
  const open = (by: AbortController) => fetch(`${base}/v1/runs/${id}/events`, { signal: by.signal })
  expect([(await open(one)).status, (await open(two)).status]).toEqual([200, 200])
  expect(await (await open(three)).json()).toMatchObject({ code: 'TOO_MANY_STREAMS' })
  one.abort()
  await expect.poll(async () => (await open(three)).status).toBe(200)
  two.abort()
  three.abort()
})

it('says which code runs here', async () => {
  const { info } = (await app.inject('/v1/openapi.json')).json()
  expect((await app.inject('/v1/version')).json()).toEqual({ version: info.version, commit: null })
})

it('tells browsers not to guess, on every kind of answer', async () => {
  for (const url of ['/v1/status', '/v1/nothing-here', '/v1/runs/not-an-id'])
    expect((await app.inject(url)).headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
})

it('lets a page on any other website read and ask how much can go, and start nothing', async () => {
  const allowed = async (method: 'GET' | 'POST' | 'OPTIONS', url: string) =>
    (await app.inject({ method, url, headers: { origin: 'https://wallet.example' } })).headers['access-control-allow-origin']
  for (const url of ['/v1/status', '/v1/mirror', '/v1/marks', '/v1/price', '/v1/swaps', '/v1/operations', '/v1/addresses'])
    expect(await allowed('GET', url), url).toBe('*')
  const may = await app.inject({ method: 'OPTIONS', url: '/v1/capacity' })
  expect(may.statusCode).toBe(204)
  expect(may.headers).toMatchObject({
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST',
    'access-control-allow-headers': 'content-type',
  })
  expect(await allowed('POST', '/v1/capacity')).toBe('*')
  for (const url of ['/v1/sessions', '/v1/runs', '/v1/experiments', '/v1/plans', '/v1/subscriptions']) {
    expect(await allowed('OPTIONS', url), url).toBeUndefined()
    expect(await allowed('POST', url), url).toBeUndefined()
  }
})
it('makes a long answer small for whoever can read it that way, and changes nothing in it', async () => {
  const plain = await app.inject('/v1/openapi.json')
  const small = await app.inject({ url: '/v1/openapi.json', headers: { 'accept-encoding': 'gzip, br' } })
  expect(small.headers['content-encoding']).toBe('gzip')
  expect(small.rawPayload.length).toBeLessThan(plain.rawPayload.length / 3)
  expect(gunzipSync(small.rawPayload).toString()).toBe(plain.body)
})

it('counts one household as one visitor', () => {
  expect(visitorOf('2001:db8:1:2:aaaa::1')).toBe(visitorOf('2001:db8:1:2:bbbb:1:2:3'))
  expect(visitorOf('2001:db8:1:3::1')).not.toBe(visitorOf('2001:db8:1:2::1'))
  expect(visitorOf('203.0.113.7')).toBe('203.0.113.7')
  expect(visitorOf('::ffff:203.0.113.7')).not.toBe(visitorOf('::ffff:203.0.113.8'))
})

it('tells an outside watchdog the truth, and reports how the laps have been running', async () => {
  // Nothing has run yet, but this copy has only just started, so that is no fault.
  const { memory, cpuSeconds, ...ready } = (await app.inject('/v1/ready')).json()
  expect(cpuSeconds).toBeGreaterThan(0)
  expect(ready).toMatchObject({ ready: true, problems: [], disk: null })
  expect(memory.used).toBeGreaterThan(10 * 2 ** 20)
  expect(memory.most / memory.used).toBeGreaterThan(0.9)
  expect(memory.most / memory.used).toBeLessThan(100)
  await publicLap('late', 'slot-1')
  await finish('late', 'COMPLETED', { stoppedAt: null, accounting: { networkFees: '450000', principalDelta: '-100000' } })
  const report = (await app.inject('/v1/operations?hours=1')).json()
  expect(report).toMatchObject({
    laps: { started: 1, home: 1, failures: [] },
    cost: { feesPerLap: '450000', lostPerLap: '100000' },
    funds: null,
    readyAccounts: 0,
  })
  for (const bad of ['hours=0', 'hours=1441', 'hours=all', 'from=yesterday', `from=${new Date(Date.now() - 1_000).toISOString()}`])
    expect((await app.inject(`/v1/operations?${bad}`)).statusCode, bad).toBe(400)
})

it('does not let one visitor keep it busy with statistics', async () => {
  const ask = async (window: string) => (await app.inject(`/v1/operations?${window}`)).statusCode
  const since = (hours: number) => `from=${new Date(Date.now() - hours * 3_600_000).toISOString()}`
  expect([await ask(since(1)), await ask(since(2)), await ask(since(3))]).toEqual([200, 200, 200])
  expect(await ask(since(4))).toBe(503)
  expect(await ask('')).toBe(200) // what everyone asks for is always answered
})

it('says that it is not ready when a transaction never gets an answer', async () => {
  await publicLap('stuck', 'slot-1')
  for (const s of ['OBSERVED', 'QUOTED', 'SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const)
    await store.moveStep('stuck', 0, s)
  await store.recordAttempt('stuck', 0, {
    network: 'testnet',
    hash: 'aa',
    source: 'acc',
    generation: (await store.lease('acc', 'stuck', 60))!,
    validUntil: 1,
  })
  expect((await app.inject('/v1/ready')).statusCode).toBe(200)
  await store.db.exec(`update events set created_at = now() - interval '6 minutes'`)
  const answer = await app.inject('/v1/ready')
  expect(answer.statusCode).toBe(503)
  expect(answer.json().problems).toEqual(['a transaction has had no answer for too long'])
})

it('warns an outside watchdog before the disk is full', async () => {
  const disk = vi.spyOn(store, 'disk')
  try {
    disk.mockResolvedValue({ free: 400_000_000, size: 500_000_000 })
    expect((await app.inject('/v1/ready')).json()).toMatchObject({ ready: true, disk: { free: 400_000_000, size: 500_000_000 } })
    disk.mockResolvedValue({ free: 50_000_000, size: 500_000_000 })
    const answer = await app.inject('/v1/ready')
    expect(answer.statusCode).toBe(503)
    expect(answer.json().problems).toEqual(['the disk is nearly full'])
  } finally {
    disk.mockRestore()
  }
})

it('shows how every public lap so far has ended', async () => {
  expect((await app.inject('/v1/status')).json().record).toBeNull()
  await publicLap('first', 'slot-1')
  await finish('first', 'COMPLETED', { stoppedAt: null })
  await store.db.exec(`update runs set created_at = now() - interval '20 minutes'`)
  store.forget('runs')
  expect((await app.inject('/v1/status')).json().record).toMatchObject({ due: 4, home: 1, neverLeft: 3 })
})

it('tells home, travelling, stopped and unknown apart', async () => {
  const dollar = async () => (await app.inject('/v1/status')).json().dollar
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
  expect(await dollar()).toBe('unknown')
  await publicLap(id(1), 'slot-1')
  expect(await dollar()).toBe('travelling')
  await finish(id(1), 'COMPLETED', { stoppedAt: null })
  expect(await dollar()).toBe('home')
  await publicLap(id(2), 'slot-2')
  await finish(id(2), 'PARTIAL', { stoppedAt: { fault: 'route', venueName: 'Pool C' } })
  expect(await dollar()).toBe('stopped')
  await publicLap(id(3), 'slot-3')
  expect(await dollar()).toBe('stopped') // a new attempt is not good news yet
  await finish(id(3), 'COMPLETED', { stoppedAt: null })
  expect(await dollar()).toBe('home')
  await publicLap(id(4), 'slot-4')
  await finish(id(4), 'PARTIAL', { stoppedAt: { fault: 'ours' } })
  const { laps } = (await app.inject('/v1/status')).json() as { laps: { how: string }[] }
  expect(laps.map(l => l.how)).toEqual(['our fault', 'home', 'stopped', 'home'])
  expect(await dollar()).toBe('home') // our fault is never blamed on the exchange
  await store.db.exec(`update runs set created_at = created_at - interval '1 hour'`)
  store.forget('runs')
  expect(await dollar()).toBe('unknown') // an old success is not good news
})

it('says so while a new copy is still making its own test pools', async () => {
  expect((await app.inject('/v1/status')).json().settingUp).toBeNull()
  expect((await app.inject('/v1/addresses')).json()).toEqual(lab)
  lab = null
  expect((await app.inject('/v1/status')).json().settingUp).toEqual({ done: 3, of: 38, problem: null })
  expect((await app.inject('/v1/addresses')).statusCode).toBe(503)
  const asked = await app.inject({ method: 'POST', url: '/v1/capacity', payload: { network: 'testnet', from: 'ODUSD', to: 'ODEUR' } })
  expect([asked.statusCode, asked.json().code, measured]).toEqual([503, 'SETTING_UP', 0])
  expect((await start(await session(), 'early-key-1')).statusCode).toBe(202) // it waits its turn
})

it('publishes its own description and hides nothing behind it', async () => {
  const paths = Object.keys((await app.inject('/v1/openapi.json')).json().paths)
  expect(paths.sort()).toEqual([
    '/v1/accounts/{who}/swaps',
    '/v1/addresses',
    '/v1/capacity',
    '/v1/capacity/{id}',
    '/v1/comparisons',
    '/v1/crossings',
    '/v1/datasets',
    '/v1/datasets/{name}',
    '/v1/evidence',
    '/v1/evidence/{id}',
    '/v1/evidence/{id}/bundle',
    '/v1/experiments',
    '/v1/experiments/{id}',
    '/v1/experiments/{id}/evidence',
    '/v1/incidents',
    '/v1/journeys',
    '/v1/losses.svg',
    '/v1/marks',
    '/v1/mirror',
    '/v1/mirror/looks/{digest}',
    '/v1/operations',
    '/v1/paid',
    '/v1/paid/looks',
    '/v1/paid/looks/{channel}',
    '/v1/paid/reports',
    '/v1/paid/tabs/{channel}',
    '/v1/plans',
    '/v1/plans/{id}',
    '/v1/plans/{id}/approve',
    '/v1/plans/{id}/execute',
    '/v1/price',
    '/v1/ready',
    '/v1/replays',
    '/v1/replays/{name}/fork',
    '/v1/rounds',
    '/v1/rounds/{id}',
    '/v1/routes',
    '/v1/runs',
    '/v1/runs/{id}',
    '/v1/runs/{id}/cancel',
    '/v1/runs/{id}/events',
    '/v1/runs/{id}/receipt',
    '/v1/scenarios',
    '/v1/send',
    '/v1/sessions',
    '/v1/status',
    '/v1/subscriptions',
    '/v1/subscriptions/{id}',
    '/v1/subscriptions/{id}/seen',
    '/v1/swaps',
    '/v1/version',
  ])
  expect((await app.inject('/v1/runs/00000000-0000-4000-8000-000000000000/receipt')).statusCode).toBe(404)
  expect((await app.inject('/v1/runs/not-an-id')).statusCode).toBe(400)
})

it('tells about real swaps only when it watches the real network', async () => {
  expect((await app.inject('/v1/swaps')).statusCode).toBe(503)
  const report = { current: true, read: 7, lost: 1 }
  const other = await buildServer({
    store,
    addresses: () => null,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: null,
    swaps: { report: () => report } as never,
    marks: () => ({ report: async () => ({ notes: 3 }), price: async () => null }) as never,
  })
  expect((await other.inject('/v1/swaps')).json()).toEqual(report)
  expect((await app.inject('/v1/marks')).statusCode).toBe(503)
  expect((await other.inject('/v1/marks')).json()).toEqual({ notes: 3 })
  // An old price is no price.
  expect((await other.inject('/v1/price')).statusCode).toBe(503)
  await other.close()
})

it('checks the swaps of one account, once for everybody who asks in the same minute', async () => {
  const account = 'GBNGN3LERFOC4QKJ3YKUZRHBGFEYZL5XCW4NQSBL2GRGV2QIZBE4UQV7'
  const [unknown, down, busy] = ['1', '2', '3'].map(n => n.repeat(64))
  const asked: object[] = []
  const report = { account, checked: 7, lost: 1 }
  const look = async (who: { account: string } | { tx: string }) => {
    asked.push(who)
    if ('tx' in who && who.tx === unknown) throw new NoSuchAccount('there is no swap in that transaction')
    if ('tx' in who && who.tx === down) throw new NoAnswer('horizon.stellar.org answered 503')
    if ('tx' in who && who.tx === busy) throw new AskedTooMuch('please try again')
    return report as never
  }
  const quiet = { store, addresses: () => null, wake: () => {}, readyAccounts: () => 0, everyMinutes: null }
  const other = await buildServer({ ...quiet, accounts: { look }, limits: { accountsPerHour: 6 } })
  const ask = (who: string) => other.inject(`/v1/accounts/${encodeURIComponent(who)}/swaps`)
  const both = await Promise.all([ask(account), ask(` ${account}`)])
  expect(both.map(a => a.json())).toEqual([report, report])
  expect(asked).toEqual([{ account }])
  expect(both[0]!.headers['access-control-allow-origin']).toBe('*')
  for (const [who, status, code] of [
    [unknown!, 404, 'NO_SUCH_ACCOUNT'],
    [down!, 503, 'NO_ANSWER'],
    [busy!, 503, 'BUSY'],
    ['hello', 400, 'BAD_ACCOUNT'],
    // A failure is not kept: this one is asked again.
    [down!, 503, 'NO_ANSWER'],
  ] as const) {
    const answer = await ask(who)
    expect([answer.statusCode, answer.json().code], who).toEqual([status, code])
  }
  expect(asked).toHaveLength(5)
  await ask('4'.repeat(64))
  expect((await ask('5'.repeat(64))).statusCode).toBe(429)
  // What is still known costs nothing.
  expect((await ask(account)).statusCode).toBe(200)
  await other.close()
  expect((await app.inject(`/v1/accounts/${account}/swaps`)).statusCode).toBe(503)
})

it('lets only a few accounts be read at once', async () => {
  const quiet = { store, addresses: () => null, wake: () => {}, readyAccounts: () => 0, everyMinutes: null }
  let finish = () => {}
  const look = () => new Promise<never>((_, no) => (finish = () => no(new NoAnswer('late'))))
  const other = await buildServer({ ...quiet, accounts: { look }, limits: { accountsAtOnce: 1 } })
  const first = other.inject(`/v1/accounts/${'6'.repeat(64)}/swaps`)
  await new Promise(done => setTimeout(done, 20))
  expect((await other.inject(`/v1/accounts/${'7'.repeat(64)}/swaps`)).json().code).toBe('BUSY')
  finish()
  expect((await first).json().code).toBe('NO_ANSWER')
  await other.close()
  const small = await buildServer({ ...quiet, accounts: { look: async () => ({}) as never }, limits: { accountsInAll: 2 } })
  const codes = []
  for (const n of ['1', '2', '3']) codes.push((await small.inject(`/v1/accounts/${n.repeat(64)}/swaps`)).statusCode)
  expect(codes).toEqual([200, 200, 503])
  await small.close()
})

it('answers about a trial whose signed files came with this copy like about one of its own', async () => {
  const other = await buildServer({
    store,
    addresses: () => null,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: null,
    evidence: 'evidence',
  })
  const kept = await other.inject('/v1/experiments/ad416415-8445-4073-bc17-96698573582a')
  expect([kept.statusCode, kept.json().scenario, kept.json().report.checks.length]).toEqual([200, 'real-swap', 7])
  expect((await other.inject('/v1/experiments/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404)
  await other.close()
})

it('shows what the watcher saw, and stops vouching for it once it is old', async () => {
  const mirror = async () => (await app.inject('/v1/mirror')).json()
  expect(await mirror()).toMatchObject({ latest: null, current: false, routes: [], looks: 0 })
  const look = (secondsAgo: number, states: string[]) => {
    const at = new Date(Date.now() - secondsAgo * 1_000).toISOString()
    return store.saveObservation('mainnet', at, {
      at,
      laps: states.map((state, i) => ({ route: `R0${i + 2}`, name: 'x', amount: '10000000', state })),
      prices: {},
    })
  }
  for (const [ago, state] of [
    [240, 'healthy'],
    [180, 'healthy'],
    [120, 'healthy'],
    [60, 'unavailable'],
  ] as const)
    await look(ago, [state, 'healthy'])
  expect((await mirror()).routes).toMatchObject([
    { route: 'R02', now: 'unavailable', confirmed: 'good' },
    { route: 'R03', now: 'healthy', confirmed: 'good' },
  ])
  await look(1, ['unavailable', 'healthy'])
  expect((await mirror()).routes[0]).toMatchObject({ now: 'unavailable', confirmed: 'bad' })
  // The look that began it can be opened by its digest, to see for oneself.
  const { observation, at } = (await mirror()).routes[0].bad.first
  const open = async (digest: string) => app.inject(`/v1/mirror/looks/${digest}`)
  expect((await open(observation)).json()).toMatchObject({
    digest: observation,
    whole: true,
    look: { at, laps: [{ state: 'unavailable' }, {}] },
  })
  expect([(await open('0'.repeat(64))).statusCode, (await open('../../etc')).statusCode]).toEqual([404, 404])
  expect((await open('nonsense')).statusCode).toBe(400)
  await look(0, []) // one look saw nothing at all
  expect((await mirror()).routes[1]).toMatchObject({ now: 'unknown', confirmed: 'good' })
  await store.db.exec(`update observations set observed_at = observed_at - interval '10 minutes'`)
  store.forget('looks')
  expect(await mirror()).toMatchObject({
    current: false,
    routes: [
      { now: 'stale', confirmed: 'unknown' },
      { now: 'stale', confirmed: 'unknown' },
    ],
  })
})

it('answers how much can go, once per question, and keeps the answer', async () => {
  const ask = (body: object) =>
    app.inject({ method: 'POST', url: '/v1/capacity', payload: { network: 'testnet', from: 'ODUSD', to: 'ODEUR', ...body } })
  const [a, b] = await Promise.all([ask({ amount: '10000' }), ask({ amount: '10000' })])
  expect([a.statusCode, b.statusCode, measured]).toEqual([200, 200, 1])
  expect(a.json().report).toMatchObject({
    best: 'B',
    candidates: [
      { id: 'B', asked: { verdict: 'pass', returned: '98715803439' } },
      { id: 'A', asked: { verdict: 'fail', reason: 'below_floor' } },
    ],
  })
  expect((await ask({ amount: '10000' })).json().id).toBe(a.json().id)
  expect((await app.inject(`/v1/capacity/${a.json().id}`)).json()).toEqual(a.json())
  expect((await app.inject('/v1/capacity/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404)
  for (const bad of [
    { amount: '0' },
    { amount: '-1' },
    { amount: 5 },
    { amount: '1.00000001' },
    { atLeast: '5' },
    { maxLossBps: 9000 },
    { to: 'DOGE' },
  ])
    expect((await ask(bad)).statusCode, JSON.stringify(bad)).toBe(400)
  expect((await ask({ from: 'USDC' })).json().code).toBe('NO_SUCH_ROUTE')
})

it('says it cannot tell when the network is out of reach, and does not flood it', async () => {
  const ask = (amount: string) =>
    app.inject({ method: 'POST', url: '/v1/capacity', payload: { network: 'mainnet', from: 'USDC', to: 'EURC', amount } })
  expect((await ask('1')).json()).toMatchObject({ code: 'NO_ANSWER' })
  await ask('2')
  await ask('3')
  expect((await ask('4')).json().code).toBe('BUSY')
  for (let i = 0; i < 8; i++) await ask('5')
  expect((await ask('6')).statusCode).toBe(429)
  expect(measured).toBe(3)
})

it('replays an incident, and always gives the same answer', async () => {
  const list = (await app.inject('/v1/datasets')).json().datasets
  expect(list.map((d: { name: string }) => d.name)).toEqual(['february', 'february-ordinary', 'august', 'august-ordinary', 'december'])
  const ask = (body: object) => app.inject({ method: 'POST', url: '/v1/replays', payload: body })
  const [a, b] = await Promise.all([ask({ dataset: 'february' }), ask({ dataset: 'february' })])
  expect(a.json()).toEqual(b.json())
  expect(a.json().replay).toMatchObject({ dataset: 'february', losses: 3, record: list[0].digest })
  expect(a.json().scenarios.length).toBeGreaterThan(2)
  expect((await app.inject('/v1/datasets/february')).json().digest).toBe(list[0].digest)
  for (const bad of [{}, { dataset: 'march' }, { dataset: 'february', delay: 7 }, { dataset: '../../.data/keys' }])
    expect((await ask(bad)).statusCode).toBe(400)
  expect((await app.inject('/v1/datasets/march')).statusCode).toBe(400)
})

it('replays 6 December, and offers no moment of it to trade through', async () => {
  const { replay, scenarios } = (await app.inject({ method: 'POST', url: '/v1/replays', payload: { dataset: 'december' } })).json()
  expect(replay).toMatchObject({ losses: 6, kind: { others: { pools: 45, quietByStart: 2 }, off: { pools: 51 } } })
  expect(scenarios).toEqual([])
  const plan = await app.inject({
    method: 'POST',
    url: '/v1/plans',
    headers: { authorization: `Bearer ${await session()}`, 'idempotency-key': 'december-1' },
    payload: { dataset: 'december', moment: 'any' },
  })
  expect([plan.statusCode, plan.json().code]).toEqual([400, 'CANNOT_PLAN'])
})

it('starts an experiment once per key, and only from the list', async () => {
  const token = await session()
  const begin = (pass: string, key: string, scenario = 'poor-execution') =>
    app.inject({
      method: 'POST',
      url: '/v1/experiments',
      headers: { authorization: `Bearer ${pass}`, 'idempotency-key': key },
      payload: { scenario },
    })
  expect((await app.inject('/v1/scenarios')).json().scenarios).toHaveLength(13)
  expect((await begin('nobody', 'key-00000')).statusCode).toBe(401)
  expect((await begin(token, 'key-00001', 'drain-the-public-pool')).statusCode).toBe(400)
  const first = await begin(token, 'key-00001')
  expect([first.statusCode, first.json().created, woken]).toEqual([202, true, 1])
  const again = await begin(token, 'key-00001')
  expect([again.statusCode, again.json()]).toEqual([200, { id: first.json().id, created: false }])
  expect((await begin(token, 'key-00001', 'slow-bridge')).statusCode).toBe(409)
  const { id } = first.json()
  expect((await app.inject(`/v1/experiments/${id}`)).json()).toMatchObject({
    id,
    scenario: 'poor-execution',
    state: 'waiting',
    timeline: [],
    report: null,
  })
  expect((await app.inject(`/v1/experiments/${id}/evidence`)).statusCode).toBe(404)

  // One worker takes it, and nobody else can.
  expect(await store.claimExperiment()).toEqual({ id, scenario: 'poor-execution' })
  expect(await store.claimExperiment()).toBeNull()
  await store.addMoment(id, { text: 'one' })
  await store.addMoment(id, { text: 'two' })
  expect((await app.inject(`/v1/experiments/${id}`)).json()).toMatchObject({
    state: 'running',
    timeline: [{ text: 'one' }, { text: 'two' }],
  })

  expect((await begin(token, 'key-00002')).statusCode).toBe(202)
  expect((await begin(await session(), 'key-00003')).statusCode).toBe(503)
  // A restart closes what was running, keeps what was waiting, and claims nothing about either.
  expect(await store.dropInterruptedExperiments()).toBe(1)
  expect((await app.inject(`/v1/experiments/${id}`)).json()).toMatchObject({ state: 'could not finish', report: null })
  expect((await begin(token, 'key-00004')).statusCode).toBe(429)
})

it('starts a trip through a real app, and keeps it apart from the laps', async () => {
  const token = await session()
  const { journeys } = (await app.inject('/v1/journeys')).json()
  expect(journeys.map((j: { id: string }) => j.id)).toContain('R05')
  const trip = await start(token, 'trip-0001', { route: 'R02' })
  expect(trip.statusCode).toBe(202)
  expect((await start(token, 'trip-0002', { route: 'R02', amount: '5' })).json().code).toBe('BAD_AMOUNT')
  expect(await store.runsWaiting(['R01'])).toBe(0)
  const seen = (await app.inject(`/v1/runs/${trip.json().id}`)).json()
  expect(seen).toMatchObject({ route: 'R02', report: null, journey: null })
})

it('sells nothing, and charges nobody, when the shop is closed', async () => {
  const channel = `C${'A'.repeat(55)}`
  for (const url of ['/v1/paid', '/v1/paid/looks', `/v1/paid/looks/${channel}`, `/v1/paid/tabs/${channel}`])
    expect((await app.inject(url)).statusCode, url).toBe(503)
  expect((await app.inject('/v1/paid/looks/nonsense')).statusCode).toBe(400)
  const id = '00000000-0000-4000-8000-000000000000'
  expect((await app.inject({ method: 'POST', url: '/v1/paid/reports', payload: { order: id, report: id } })).statusCode).toBe(503)
})

const post = (url: string, token: string, payload: object = {}, key = 'plan-key-1') =>
  app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}`, 'idempotency-key': key }, payload })
it('goes from a public answer to an approved trade, and approves nothing else', async () => {
  const token = await session()
  const answer = (
    await app.inject({ method: 'POST', url: '/v1/capacity', payload: { network: 'testnet', from: 'ODUSD', to: 'ODEUR', amount: '10000' } })
  ).json()
  const made = await post('/v1/plans', token, { capacity: answer.id, first: 'A' })
  expect(made.statusCode).toBe(202)
  const { id } = made.json()
  expect((await post('/v1/plans', token, { capacity: answer.id, first: 'A' })).json()).toEqual({ id, created: false })
  expect((await app.inject(`/v1/plans/${id}`)).json()).toMatchObject({
    state: 'waiting',
    offers: [],
    report: null,
    terms: { first: 'A', basis: { kind: 'capacity', report: answer.id, digest: answer.digest } },
  })
  expect((await post(`/v1/plans/${id}/approve`, token, { digest: 'x', place: 'B' })).json().code).toBe('NOT_APPROVED')

  // The worker asks the guard, and offers what it allowed.
  await store.plans.claim()
  await store.plans.offer(
    id,
    [
      { place: 'A', name: 'Pool A', code: 14, why: 'x', receives: '90661089388', atLeast: null },
      { place: 'B', name: 'Pool B', code: 0, why: null, receives: '98715803439', atLeast: '98222224421' },
    ] as never,
    true,
  )
  const { offerDigest, state } = (await app.inject(`/v1/plans/${id}`)).json()
  expect(state).toBe('your turn')
  expect((await post(`/v1/plans/${id}/execute`, token)).statusCode).toBe(409)
  expect((await post(`/v1/plans/${id}/approve`, token, { digest: offerDigest, place: 'A' })).statusCode).toBe(409)
  expect((await post(`/v1/plans/${id}/approve`, await session(), { digest: offerDigest, place: 'B' })).statusCode).toBe(409)
  expect((await post(`/v1/plans/${id}/approve`, 'nobody', { digest: offerDigest, place: 'B' })).statusCode).toBe(401)
  expect((await post(`/v1/plans/${id}/approve`, token, { digest: offerDigest, place: 'B', atLeast: '1' })).statusCode).toBe(400)
  expect((await post(`/v1/plans/${id}/approve`, token, { digest: offerDigest, place: 'B' })).json()).toMatchObject({
    place: 'B',
    atLeast: '98222224421',
  })
  expect((await post(`/v1/plans/${id}/execute`, token)).statusCode).toBe(202)
  expect((await post(`/v1/plans/${id}/execute`, token)).statusCode).toBe(409)

  expect((await app.inject('/v1/comparisons')).json()).toEqual({ comparisons: [] })
  await store.finishExperiment(id, 'as expected', { plan: { choice: { place: 'B' } } }, null)
  expect((await app.inject('/v1/comparisons')).json().comparisons).toMatchObject([
    { id, first: { place: 'Pool A', code: 14 }, used: { place: 'Pool B', code: 0 }, better: '8054714051' },
  ])
})
it('turns moments from both incidents into plans, and refuses anything it cannot rebuild', async () => {
  const token = await session()
  const fork = await post('/v1/replays/february/fork', token, { moment: 'empty-market' }, 'fork-key-1')
  expect(fork.statusCode).toBe(202)
  expect((await app.inject(`/v1/plans/${fork.json().id}`)).json().terms).toMatchObject({
    first: 'then',
    basis: { kind: 'moment', dataset: 'february' },
  })
  for (const [body, code] of [
    [{ dataset: 'february', moment: 'tomorrow' }, 400],
    [{ dataset: 'february' }, 400],
    [{ amount: '5', dataset: 'august', moment: 'normal' }, 400],
    [{ amount: '0' }, 400],
    [{ capacity: '00000000-0000-4000-8000-000000000000' }, 404],
  ] as const) {
    expect([body, (await post('/v1/plans', token, body, 'other-key')).statusCode]).toEqual([body, code])
  }
  expect((await post('/v1/replays/august/fork', token, { moment: 'first-loss' }, 'fork-key-2')).statusCode).toBe(202)
  expect((await post('/v1/plans', await session(), {}, 'third-key')).statusCode).toBe(503) // two are open already
})
it("cancels your own lap before it starts, and nobody else's", async () => {
  const [mine, theirs] = [await session(), await session()]
  const { id } = (await start(mine, 'key-00001')).json()
  expect((await post(`/v1/runs/${id}/cancel`, theirs)).statusCode).toBe(409)
  expect((await post(`/v1/runs/${id}/cancel`, mine)).json()).toEqual({ cancelled: 'closed' })
  expect((await app.inject(`/v1/runs/${id}`)).json()).toMatchObject({ state: 'BLOCKED', cancelled: true })
  expect((await app.inject(`/v1/runs/${id}`)).json().state).toBe('BLOCKED')
})

it('signs up an address that repeats the word, tells it once, and forgets it when asked', async () => {
  const heard: { id: string; body: any }[] = []
  let honest = true
  const key = evidence.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const listener = createServer(async (request, answer) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { id, message } = await readAlert(request.headers, body, key)
    if (message.type !== 'hello') heard.push({ id, body: message })
    answer.end(JSON.stringify({ challenge: message.type === 'hello' && honest ? message.challenge : 'no' }))
  })
  await new Promise<void>(done => listener.listen(0, '127.0.0.1', done))
  try {
    const url = `http://127.0.0.1:${(listener.address() as { port: number }).port}/alerts`
    const token = await session()
    honest = false
    expect((await post('/v1/subscriptions', token, { url })).json().code).toBe('ADDRESS_NOT_CONFIRMED')
    honest = true
    for (const bad of ['http://10.0.0.1/', 'https://127.0.0.1/', 'https://localhost/', 'https://[::1]/', 'ftp://x'])
      expect((await post('/v1/subscriptions', token, { url: bad })).json().code).toBe('ADDRESS_NOT_CONFIRMED')
    expect((await post('/v1/subscriptions', token, { url })).statusCode).toBe(429)
    expect((await post('/v1/subscriptions', 'nobody', { url })).statusCode).toBe(401)
    const id = '00000000-0000-4000-8000-000000000009'
    await store.alerts.subscribe(id, 'secret', url, 'testnet')

    const signal = {
      key: 'testnet/R01',
      network: 'testnet',
      place: 'The public dollar',
      size: '1',
      severity: 'stopped',
      title: 'It stopped',
      detail: {},
    }
    for (const good of [false, false, null, true, true])
      await store.alerts.apply([
        { ...signal, good },
        { ...signal, key: 'mainnet/R02', network: 'mainnet', good },
      ])
    await sendDue(store, evidence.privateKey, { local: true })
    await sendDue(store, evidence.privateKey, { local: true })
    expect(heard.map(h => h.body.what).sort()).toEqual(['over', 'started'])
    const { incidents } = (await app.inject('/v1/incidents?open=false&network=testnet')).json()
    expect(incidents).toMatchObject([{ key: 'testnet/R01', title: 'It stopped' }])
    expect((await app.inject('/v1/incidents?open=true')).json()).toEqual({ incidents: [] })
    expect((await app.inject(`/v1/subscriptions/${id}`)).statusCode).toBe(404)
    const own = { headers: { authorization: 'Bearer secret' } }
    expect((await app.inject({ url: `/v1/subscriptions/${id}`, ...own })).json().deliveries.map((d: { state: string }) => d.state)).toEqual(
      ['sent', 'sent'],
    )
    expect((await app.inject({ method: 'DELETE', url: `/v1/subscriptions/${id}`, ...own })).json()).toEqual({ forgotten: true })
    expect((await app.inject({ url: `/v1/subscriptions/${id}`, ...own })).statusCode).toBe(404)
  } finally {
    listener.close()
  }
})

it('shows how each route has done lately', async () => {
  await publicLap('a', 'k1')
  await finish('a', 'COMPLETED', null)
  await publicLap('b', 'k2')
  await finish('b', 'PARTIAL', null)
  await publicLap('c', 'k3') // still waiting, so it has no result to show
  const { routes } = (await app.inject('/v1/routes')).json()
  expect(routes).toHaveLength(10)
  expect(routes[0]).toMatchObject({
    route: 'R01',
    tried: 2,
    completed: 1,
    seconds: 0,
    runs: [
      { id: 'b', state: 'PARTIAL' },
      { id: 'a', state: 'COMPLETED' },
    ],
  })
  expect(routes[9]).toMatchObject({ route: 'R10', tried: 0, completed: 0, seconds: null, lastCompleted: null })
})

it('sends no dollar while the books do not add up, and says why', async () => {
  await store.hold('R01', 'some lap', 'one unit is missing')
  const { token } = (await app.inject({ method: 'POST', url: '/v1/sessions' })).json()
  const ask = () =>
    app.inject({
      method: 'POST',
      url: '/v1/runs',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'while on hold' },
      payload: { route: 'R01' },
    })
  expect(await ask()).toMatchObject({ statusCode: 503 })
  expect((await app.inject('/v1/status')).json().onHold).toMatchObject({ run: 'some lap', why: 'one unit is missing' })
  expect((await app.inject('/v1/ready')).json().problems).toContain('laps are on hold: one unit is missing')
  await store.resume('R01')
  expect((await ask()).statusCode).toBe(202)
})
