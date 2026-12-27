import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { type Mirror, type RouteWatch, type Status, type Watched, readAlert } from '@orbit/sdk'
import { RETRY_AFTER, checkAddress, isPublic, post, sendDue, signals, signedHeaders } from '../src/index.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() => store.db.exec('truncate deliveries, seen_alerts, subscriptions, alerts'))
afterAll(() => store.close())
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

it('knows a private address however it is written', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.31.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    'nonsense',
  ])
    expect([ip, isPublic(ip)]).toEqual([ip, false])
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888'])
    expect([ip, isPublic(ip)]).toEqual([ip, true])
})

it('refuses an address that leads inside, even if only one of its answers does', async () => {
  const look = (...ips: string[]) => ({ look: async () => ips })
  await expect(checkAddress('https://good.example/x', look('1.1.1.1'))).resolves.toMatchObject({ ip: '1.1.1.1' })
  for (const [url, o] of [
    ['https://a.example', look('1.1.1.1', '10.0.0.1')],
    ['https://a.example', look()],
    ['http://a.example', look('1.1.1.1')],
    ['https://a.example:8443', look('1.1.1.1')],
    ['https://me:pw@a.example', look('1.1.1.1')],
    ['https://2130706433/', {}],
    ['https://0x7f.1/', {}],
    ['http://127.0.0.1:1/', {}],
    ['http://localhost:1/', { local: true }],
  ] as const)
    await expect(checkAddress(url, o), url).rejects.toThrow()
})

it('never follows a redirect, and never reads a long answer', async () => {
  let reached = 0
  const server = createServer((request, answer) => {
    if (request.url === '/secret') reached++
    if (request.url === '/long') return void answer.end('x'.repeat(50_000))
    answer.writeHead(302, { location: '/secret' }).end()
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  expect((await post(`${at}/`, {}, '{}', { local: true })).status).toBe(302)
  await expect(post(`${at}/long`, {}, '{}', { local: true })).rejects.toThrow('too long')
  expect(reached).toBe(0)
  server.close()
})

it('signs so that nothing can be changed or sent again later', async () => {
  const body = JSON.stringify({ type: 'hello', challenge: 'x' })
  const good = signedHeaders('n1', body, privateKey)
  expect(await readAlert(good, body, key)).toEqual({ id: 'n1', message: { type: 'hello', challenge: 'x' } })
  await expect(readAlert(good, body.replace('x', 'y'), key)).rejects.toThrow('not signed')
  await expect(readAlert({ ...good, 'halley-id': 'n2' }, body, key)).rejects.toThrow('not signed')
  await expect(readAlert(signedHeaders('n1', body, privateKey, Math.floor(Date.now() / 1000) - 301), body, key)).rejects.toThrow('too old')
  await expect(readAlert({}, body, key)).rejects.toThrow('too old')
})

it('says which place broke when it knows, and blames nobody when it cannot tell', () => {
  const stop = { step: 'home', venue: 'C', venueName: 'Pool C', fault: 'route', code: 13, reason: 'the prices disagree' }
  const says = (found?: object, step = 'home') => {
    const status = { everyMinutes: 5, dollar: 'stopped', onHold: null, lastLap: { report: { stoppedAt: { ...stop, step, found } } } }
    return signals(status as unknown as Status, {} as Mirror, { upSeconds: 0, watchSeconds: null })[0]!.title
  }
  expect(says()).toBe('The dollar stopped at Pool C: the prices disagree')
  expect(says({ place: 'Price 1', fault: 'lies', says: 'Price 1 is wrong.' })).toBe('The dollar stopped. Price 1 is wrong.')
  const unclear = { place: null, fault: null, says: 'We cannot tell what it is.' }
  expect(says(unclear)).toBe('The dollar stopped. It was on its way through Pool C: the prices disagree. We cannot tell what it is.')
  expect(says(unclear, 'refusal')).toBe(
    'The dollar stopped. It was home already, and its last check was at Pool C: the prices disagree. We cannot tell what it is.',
  )
})

const problem = (good: boolean | null) => [
  { key: 'k', network: 'testnet', place: 'p', size: null, severity: 'stopped', good, title: 't', detail: {} },
]
it('opens one alert per problem, reminds each hour until told "seen", and keeps it open when we cannot see', async () => {
  const [a, b] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b']
  await store.alerts.subscribe(a, 'ta', 'https://a.example', null)
  await store.alerts.subscribe(b, 'tb', 'https://b.example', 'mainnet')
  expect(await store.alerts.apply(problem(false))).toEqual({ opened: ['k'], closed: [] })
  expect(await store.alerts.apply(problem(false))).toEqual({ opened: [], closed: [] })
  expect(await store.alerts.apply(problem(null))).toEqual({ opened: [], closed: [] })
  const kinds = async () => (await store.alerts.deliveries(a)).map(d => d.kind).sort()
  await store.db.exec(
    `update alerts set opened_at = opened_at - interval '61 minutes'; update subscriptions set created_at = created_at - interval '2 hours'`,
  )
  await store.alerts.apply(problem(false))
  await store.alerts.apply(problem(false))
  expect(await kinds()).toEqual(['started', 'still going'])
  const [incident] = await store.alerts.list({ open: true, limit: 10 })
  expect([await store.alerts.seen(a, incident!.id), await store.alerts.seen(a, incident!.id)]).toEqual([true, false])
  await store.db.exec(`update alerts set opened_at = opened_at - interval '60 minutes'`)
  await store.alerts.apply(problem(false))
  expect(await kinds()).toEqual(['started', 'still going'])
  expect(await store.alerts.apply(problem(true))).toEqual({ opened: [], closed: ['k'] })
  expect(await kinds()).toEqual(['over', 'started', 'still going'])
  expect(await store.alerts.deliveries(b)).toEqual([]) // it asked about another network
})

it('changes how serious an open alert is, when that changes', async () => {
  const [p] = problem(false)
  await store.alerts.apply([{ ...p!, severity: 'warning' }])
  await store.alerts.apply([p!])
  expect(await store.alerts.list({ open: true, limit: 10 })).toMatchObject([{ key: 'k', severity: 'stopped' }])
})

it('tries again with longer waits, puts a message aside in the end, and stops after three of those', async () => {
  const id = '00000000-0000-4000-8000-00000000000a'
  await store.alerts.subscribe(id, 't', 'https://a.example', null)
  const nowhere = { look: async () => ['10.0.0.1'] } // the name now leads inside
  for (let n = 0; n < 3; n++) {
    await store.alerts.apply(problem(n % 2 === 1))
    for (let i = 0; i <= RETRY_AFTER.length; i++) {
      expect(await sendDue(store, privateKey, nowhere)).toBe(1)
      expect(await sendDue(store, privateKey, nowhere)).toBe(0) // not before its time
      await store.db.exec(`update deliveries set next_at = now() where state = 'waiting'`)
    }
    expect((await store.alerts.subscription(id, 't'))!.active).toBe(n < 2)
  }
  const all = await store.alerts.deliveries(id)
  expect(all.map(d => [d.state, d.attempts])).toEqual(Array(3).fill(['given up', RETRY_AFTER.length + 1]))
  expect(all[0]!.last_error).toContain('cannot be reached')
})

const status = (o: Partial<Status>) =>
  ({
    network: 'testnet',
    dollar: 'home',
    travelling: false,
    lastLap: { id: 'r', createdAt: new Date().toISOString() },
    lastHome: null,
    laps: [],
    everyMinutes: 5,
    waiting: 0,
    readyAccounts: 0,
    ...o,
  }) as unknown as Status
const fine: Watched = { now: 'healthy', confirmed: 'good', bad: null }
const unseen: Watched = { now: 'stale', confirmed: 'unknown', bad: null }
const mirror = (o: Partial<Mirror>) =>
  ({
    latest: null,
    digest: null,
    current: true,
    routes: [],
    dollar: fine,
    stellar: fine,
    looks: 0,
    since: null,
    events: {},
    ...o,
  }) as unknown as Mirror
const way = (o: Partial<RouteWatch>): RouteWatch => ({
  route: 'R02',
  name: 'x',
  amount: '10000000',
  ...fine,
  limit: false,
  hoursTooMuch: 0,
  ...o,
})
const good = (s: Status, m: Mirror, upSeconds = 10_000) =>
  Object.fromEntries(signals(s, m, { upSeconds, watchSeconds: 60 }).map(x => [x.key, x.good]))
it('tells a route that stopped apart from us losing sight', () => {
  expect(good(status({}), mirror({}))).toEqual({
    'halley/hold': true,
    'testnet/R01': true,
    'halley/laps': true,
    'halley/watcher': true,
    'mainnet/ledgers': true,
    'mainnet/USDC': true,
  })
  expect(good(status({ onHold: { run: 'r', why: 'one unit is missing', since: '' } }), mirror({}))).toMatchObject({
    'halley/hold': false,
    'testnet/R01': true,
  })
  expect(good(status({ dollar: 'stopped' }), mirror({}))).toMatchObject({ 'testnet/R01': false, 'halley/laps': true })
  const blind = [
    status({ dollar: 'unknown', lastLap: null }),
    mirror({ current: false, dollar: unseen, stellar: unseen, routes: [way(unseen)] }),
  ] as const
  expect(good(...blind)).toEqual({
    'halley/hold': true,
    'testnet/R01': null,
    'halley/laps': false,
    'halley/watcher': false,
    'mainnet/ledgers': null,
    'mainnet/USDC': null,
    'mainnet/R02/10000000': null,
  })
  // Just after starting we have not had the time to see anything yet.
  expect(good(...blind, 5)).toMatchObject({ 'halley/laps': null, 'halley/watcher': null })
  expect(good(status({}), mirror({ routes: [way({ now: 'unavailable', confirmed: 'bad' })] }))).toMatchObject({
    'mainnet/R02/10000000': false,
  })
})
