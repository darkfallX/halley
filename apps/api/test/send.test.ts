import { generateKeyPairSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { type Store, openStore } from '@orbit/db'
import type { News, Watch } from '@orbit/mirror'
import { Halley, type MaySend, type PaperState } from '@orbit/sdk'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { Alerter } from '../src/alerts.ts'
import { newsOf, sender } from '../src/send.ts'
import { buildServer } from '../src/server.ts'

let store: Store
let app: FastifyInstance
let asked: [object, News][] = []
let broken = false
const settings = () => ({ store, everyMinutes: null, orbitMinutes: null, readyAccounts: () => 0, watchSeconds: 60 })
const build = (more: object = {}) =>
  buildServer({
    ...settings(),
    addresses: () => null,
    wake: () => {},
    limits: { sendsPerHour: 6, freshSendsPerHour: 4 },
    send: async (question, news) => {
      asked.push([question, news])
      await new Promise(done => setTimeout(done, 20))
      if (broken) throw new Error('a fault of ours')
      return { answer: 'go', n: asked.length } as unknown as MaySend
    },
    ...more,
  })
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(async () => {
  await store.db.exec('truncate observations, alerts, subscriptions, deliveries, seen_alerts')
  asked = []
  broken = false
  app = await build()
})
afterEach(async () => {
  vi.useRealTimers()
  await app.close()
})
afterAll(() => store.close())
const get = (query: string, ip = '203.0.113.1') => app.inject({ url: `/v1/send?${query}`, remoteAddress: ip })

it('works an equal question out once, and again when that answer is a quarter of a minute old', async () => {
  const [a, b] = await Promise.all([get('from=USDC&to=EURC&amount=1000'), get('from=USDC&to=EURC&amount=1000.0')])
  expect([a.json(), b.json()]).toEqual([
    { answer: 'go', n: 1 },
    { answer: 'go', n: 1 },
  ])
  expect(asked[0]![0]).toEqual({ from: 'USDC', to: 'EURC', amount: 1_000_0000000n })
  expect((await get('from=USDC&to=EURC&amount=1000&maxLoss=0.25')).json().n).toBe(2)
  expect(asked[1]![0]).toMatchObject({ maxLossBps: 25 })
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 15_001 })
  expect((await get('from=USDC&to=EURC&amount=1000')).json().n).toBe(3)
})

it('turns down what is no question, before it asks anybody', async () => {
  for (const [query, code] of [
    ['from=USDC&to=EURC', 'BAD_REQUEST'],
    ['from=USDC&to=EURC&amount=0', 'BAD_AMOUNT'],
    ['from=USDC&to=EURC&amount=01', 'BAD_AMOUNT'],
    ['from=USDC&to=EURC&amount=-5', 'BAD_REQUEST'],
    ['from=USDC&to=EURC&amount=1e3', 'BAD_REQUEST'],
    ['from=USDC&to=EURC&amount=1.00000001', 'BAD_REQUEST'],
    ['from=USDC&to=EURC&amount=5&amount=6', 'BAD_REQUEST'],
    ['from=USDC&to=USDC&amount=5', 'NO_SUCH_ROUTE'],
    ['from=USDC&to=DOGE&amount=5', 'BAD_REQUEST'],
    ['from=USDC&to=EURC&amount=5&maxLoss=0', 'BAD_LIMIT'],
    ['from=USDC&to=EURC&amount=5&maxLoss=3.01', 'BAD_LIMIT'],
    ['from=USDC&to=EURC&amount=5&maxLoss=50', 'BAD_REQUEST'],
    ['from=USDC&to=EURC&amount=5&maxloss=1', 'BAD_REQUEST'],
  ] as const) {
    const answer = await get(query)
    expect([answer.statusCode, answer.json().code], query).toEqual([400, code])
  }
  expect((await get('from=USDC&to=EURC&amount=5&maxLoss=3')).statusCode).toBe(200)
  expect(asked).toHaveLength(1)
})

it('has a limit for each visitor and one for everybody, and never keeps a failure', async () => {
  broken = true
  expect((await get('from=USDC&to=XLM&amount=1')).json().code).toBe('INTERNAL')
  broken = false
  expect((await get('from=USDC&to=XLM&amount=1')).statusCode).toBe(200)
  for (const n of [2, 3]) expect((await get(`from=USDC&to=XLM&amount=${n}`)).statusCode).toBe(200)
  expect((await get('from=USDC&to=XLM&amount=4')).json().code).toBe('BUSY')
  expect((await get('from=USDC&to=XLM&amount=3')).statusCode).toBe(200) // this one is known
  expect((await get('from=USDC&to=XLM&amount=3')).statusCode).toBe(429)
  expect((await get('from=USDC&to=XLM&amount=3', '203.0.113.2')).statusCode).toBe(200)
  expect(asked).toHaveLength(4)
})

it('works a burst out a few at a time, and turns away what would wait too long', async () => {
  let [inside, most] = [0, 0]
  const busy = await build({
    limits: { sendsAtOnce: 3, sendsWaiting: 4 },
    send: async () => {
      most = Math.max(most, ++inside)
      await new Promise(done => setTimeout(done, 20))
      inside--
      return { answer: 'go' } as unknown as MaySend
    },
  })
  const ask = (n: number, ip = '203.0.113.1') =>
    busy.inject({ url: `/v1/send?from=USDC&to=EURC&amount=${n}`, remoteAddress: ip }).then(a => a.json().code ?? a.json().answer)
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => ask(i + 1)))
  expect(answers.sort()).toEqual([...Array(3).fill('BUSY'), ...Array(7).fill('go')])
  expect(most).toBe(3)
  // The door opens again, and one visitor alone cannot keep it shut.
  for (let n = 11; n <= 20; n++) expect(await ask(n)).toBe('go')
  expect(await ask(21)).toBe('TOO_MANY_QUESTIONS')
  expect(await ask(21, '203.0.113.2')).toBe('go')
  await busy.close()
})

it("asks the providers through a small queue of its own, apart from the watcher's", async () => {
  const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
  let [inside, most] = [0, 0]
  const providers = new Set<string>()
  const send = sender(watch, async (url, init) => {
    if (init?.method !== 'POST') return new Response('{}')
    providers.add(String(url))
    most = Math.max(most, ++inside)
    await new Promise(done => setTimeout(done, 5))
    inside--
    return new Response('{}')
  })
  const none = { look: null, everywhere: [], at: [] }
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => send({ from: 'USDC', to: 'EURC', amount: BigInt(i + 1) }, none)))
  expect(all.every(a => a.answer === 'cannot tell')).toBe(true)
  expect(most).toBe(3)
  // The watcher's provider is only asked when the others are of no use.
  expect([...providers]).toEqual([...watch.rpc.slice(1), watch.rpc[0]])
})

it('is open to every website, described, and switched off without a way to ask', async () => {
  expect((await get('from=USDC&to=EURC&amount=5')).headers['access-control-allow-origin']).toBe('*')
  const { paths } = (await app.inject('/v1/openapi.json')).json()
  expect(paths['/v1/send'].get.parameters.map((p: { name: string }) => p.name)).toEqual(['from', 'to', 'amount', 'maxLoss'])
  const off = await build({ send: undefined })
  expect((await off.inject('/v1/send?from=USDC&to=EURC&amount=5')).statusCode).toBe(503)
  await off.close()
})

it('can be asked through the library', async () => {
  const halley = new Halley(await app.listen({ port: 0, host: '127.0.0.1' }))
  expect(await halley.maySend({ from: 'USDC', to: 'EURC', amount: '12.5', maxLoss: '0.1' })).toMatchObject({ answer: 'go' })
  expect(asked[0]![0]).toEqual({ from: 'USDC', to: 'EURC', amount: 125_000_000n, maxLossBps: 10 })
  await expect(halley.maySend({ from: 'USDC', to: 'USDC', amount: '1' })).rejects.toMatchObject({ code: 'NO_SUCH_ROUTE' })
})

it('brings the newest prices and every open problem to the question', async () => {
  const halley = new Alerter({ ...settings(), key: generateKeyPairSync('ed25519').privateKey })
  const price = (usd: string) => ({ usd, used: [], rejected: [] })
  const trip = (state: PaperState, stop: object) => ({
    route: 'R11',
    name: 'Out through Aquarius',
    amount: '10000000',
    state,
    stoppedAt: null,
    reason: null,
    why: null,
    stops: [{ from: 'USDC', to: 'EURC' }],
    ...stop,
  })
  const look = (secondsAgo: number, laps: object[], usdc = '100000000000000') => {
    const at = new Date(Date.now() - secondsAgo * 1_000).toISOString()
    return store.saveObservation('mainnet', at, { at, laps, prices: { USDC: price(usdc) }, problems: [], ledgers: { from: 1, to: 1 } })
  }
  expect(await newsOf(store)).toEqual({ look: null, everywhere: [], at: [] })
  const closed = { stoppedAt: 'Aquarius USDC/EURC pool', reason: 'frozen', why: 'trading in this pool is switched off' }
  for (const ago of [120, 60, 0]) await look(ago, [trip('unavailable', closed)], '90000000000000')
  await halley.look()
  await get('from=USDC&to=EURC&amount=5')
  expect(asked[0]![1]).toMatchObject({
    look: { prices: { USDC: { usd: '90000000000000' } } },
    everywhere: ['USDC is away from one dollar'],
    at: [
      {
        venue: 'Aquarius USDC/EURC pool',
        coins: ['USDC', 'EURC'],
        size: 10_000_000n,
        title: '$1 would not get home by "Out through Aquarius". It would stop at Aquarius USDC/EURC pool',
      },
    ],
  })
  // Once it is over, nobody is held back by it.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 600_000 })
  for (const ago of [120, 60, 0]) await look(ago, [trip('healthy', {})])
  await halley.look()
  expect(await newsOf(store)).toMatchObject({ everywhere: [], at: [] })
})
