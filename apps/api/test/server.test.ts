import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { openStore, type Store } from '@orbit/db'
import { Halley, type RunEvent } from '@orbit/sdk'
import { PUBLIC_LAP, buildServer } from '../src/server.ts'

let store: Store
let app: FastifyInstance
let woken = 0
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(async () => {
  await store.db.exec('truncate runs, steps, attempts, events, outbox, leases, sessions, observations')
  woken = 0
  const manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
  app = await buildServer({ store, manifest, wake: () => woken++, readyAccounts: () => 0, everyMinutes: 5, watchSeconds: 60, limits: { lapsPerSession: 2, sessionsPerHour: 3, waiting: 3 } })
})
afterEach(() => app.close())

const session = async () => (await app.inject({ method: 'POST', url: '/v1/sessions' })).json().token as string
const start = (token: string, key: string, body: object = { route: 'R01' }) =>
  app.inject({ method: 'POST', url: '/v1/runs', headers: { authorization: `Bearer ${token}`, 'idempotency-key': key }, payload: body })
const steps = ['out', 'home', 'refusal']
const publicLap = (id: string, key: string) => store.createRun(id, { network: 'testnet', actor: PUBLIC_LAP, idempotencyKey: key, route: 'R01', params: { atoms: '10000000' }, steps })
const finish = async (id: string, to: 'COMPLETED' | 'PARTIAL', report: object | null) => {
  for (const state of ['VALIDATING', 'PLANNED', 'READY', 'RUNNING', 'RECONCILING', to] as const) await store.moveRun(id, state)
  if (report) await store.saveResult(id, report, { 'manifest.json': '{}' })
}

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
  for (const amount of ['0', '0.0001', '1001', '-1', '1e3', '01', '1.00000001', 5, null]) expect((await start(token, 'key-00002', { route: 'R01', amount })).statusCode, String(amount)).toBe(400)
  expect((await start(token, 'key-00002', { route: 'R01', destination: 'GABC' })).statusCode).toBe(400)
  expect((await start(token, 'key-00002', { route: 'R99' })).statusCode).toBe(400)
  expect((await start(token, 'short')).statusCode).toBe(400)
  expect((await store.session(token))!.runs_left).toBe(2) // none of that cost anything
  await start(token, 'key-00003')
  await start(token, 'key-00004')
  expect((await start(token, 'key-00005')).json().code).toBe('SESSION_USED_UP')
  expect(await store.runsWaiting()).toBe(2)
})

it('limits sessions per visitor and the length of the queue', async () => {
  const [a, b] = [await session(), await session()]
  await session()
  expect((await app.inject({ method: 'POST', url: '/v1/sessions' })).statusCode).toBe(429)
  for (const [token, key] of [[a, 'key-00001'], [a, 'key-00002'], [b, 'key-00003']] as const) expect((await start(token, key)).statusCode).toBe(202)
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
  expect(await dollar()).toBe('home') // our fault is never blamed on the exchange
  await store.db.exec(`update runs set created_at = created_at - interval '1 hour'`)
  expect(await dollar()).toBe('unknown') // an old success is not good news
})

it('publishes its own description and hides nothing behind it', async () => {
  const paths = Object.keys((await app.inject('/v1/openapi.json')).json().paths)
  expect(paths.sort()).toEqual(['/v1/mirror', '/v1/runs', '/v1/runs/{id}', '/v1/runs/{id}/events', '/v1/runs/{id}/receipt', '/v1/sessions', '/v1/status'])
  expect((await app.inject('/v1/runs/00000000-0000-4000-8000-000000000000/receipt')).statusCode).toBe(404)
  expect((await app.inject('/v1/runs/not-an-id')).statusCode).toBe(400)
})

it('shows what the watcher saw, and stops vouching for it once it is old', async () => {
  const mirror = async () => (await app.inject('/v1/mirror')).json()
  expect(await mirror()).toMatchObject({ latest: null, current: false, routes: [], looks: 0 })
  const look = (secondsAgo: number, states: string[]) => {
    const at = new Date(Date.now() - secondsAgo * 1_000).toISOString()
    return store.saveObservation('mainnet', at, { at, laps: states.map((state, i) => ({ route: `R0${i + 2}`, name: 'x', amount: '10000000', state })) })
  }
  for (const [ago, state] of [[240, 'healthy'], [180, 'healthy'], [120, 'healthy'], [60, 'unavailable']] as const) await look(ago, [state, 'healthy'])
  expect((await mirror()).routes).toMatchObject([{ route: 'R02', now: 'unavailable', confirmed: 'good' }, { route: 'R03', now: 'healthy', confirmed: 'good' }])
  await look(1, ['unavailable', 'healthy'])
  expect((await mirror()).routes[0]).toMatchObject({ now: 'unavailable', confirmed: 'bad' })
  await look(0, []) // one look saw nothing at all
  expect((await mirror()).routes[1]).toMatchObject({ now: 'unknown', confirmed: 'good' })
  await store.db.exec(`update observations set observed_at = observed_at - interval '10 minutes'`)
  expect(await mirror()).toMatchObject({ current: false, routes: [{ now: 'stale', confirmed: 'unknown' }, { now: 'stale', confirmed: 'unknown' }] })
})
