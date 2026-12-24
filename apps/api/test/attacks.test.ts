import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { buildServer } from '../src/server.ts'

let store: Store
let app: FastifyInstance
beforeAll(async () => {
  store = await openStore()
  app = await buildServer({
    store,
    addresses: () => null,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: null,
    limits: { sessionsPerHour: 1_000 },
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
}, 60_000)
afterAll(async () => {
  await app.close()
  await store.close()
})

const pass = async () => (await app.inject({ method: 'POST', url: '/v1/sessions' })).json().token as string
const send = (authorization: string, key: string, payload: string | object, type = 'application/json') =>
  app.inject({
    method: 'POST',
    url: '/v1/runs',
    headers: { authorization, 'idempotency-key': key, 'content-type': type },
    payload: payload as string,
  })

it('takes text from strangers as text, never as a command to the database', async () => {
  const nasty = `x'; drop table runs; --`
  expect((await send(`Bearer ${await pass()}`, nasty, { route: 'R01' })).statusCode).toBe(202)
  expect((await send(`Bearer ' or '1'='1`, 'key-00001', { route: 'R01' })).statusCode).toBe(401)
  expect((await app.inject(`/v1/runs/${encodeURIComponent(nasty)}`)).statusCode).toBe(400)
  expect((await app.inject(`/v1/capacity/${encodeURIComponent(nasty)}`)).statusCode).toBe(400)
  expect((await store.db.query<{ idempotency_key: string }>('select idempotency_key from runs')).rows).toEqual([{ idempotency_key: nasty }])
})

it('turns down bodies that are too large, broken, of another kind, or that try to change how objects work', async () => {
  const mine = `Bearer ${await pass()}`
  expect((await send(mine, 'key-00001', { route: 'R01', amount: '1'.repeat(5_000) })).statusCode).toBe(413)
  expect((await send(mine, 'key-00001', '{"route":')).statusCode).toBe(400)
  expect((await send(mine, 'key-00001', 'route=R01', 'application/x-www-form-urlencoded')).statusCode).toBe(415)
  expect((await send(mine, 'key-00001', '{"route":"R01","__proto__":{"admin":true}}')).statusCode).toBe(400)
  expect((await send(mine, 'key-00001', '{"route":"R01","constructor":{"prototype":{"admin":true}}}')).statusCode).toBe(400)
  expect(({} as { admin?: boolean }).admin).toBeUndefined()
})

it('never sends a transaction that a visitor wrote, and never says where our keys are', async () => {
  const { paths } = (await app.inject('/v1/openapi.json')).json() as { paths: Record<string, unknown> }
  expect(JSON.stringify(paths)).not.toMatch(/"(xdr|transaction|tx|secret|envelope|destination)"\s*:/i)
  for (const url of [
    '/.data/testnet-keys.json',
    '/..%2f..%2f.data/testnet-keys.json',
    '/..%5c..%5c.data%5ctestnet-keys.json',
    '/.git/config',
    '/package.json',
  ])
    expect((await app.inject(url)).statusCode, url).toBeGreaterThanOrEqual(400)
})

it('lets no visitor act on what belongs to another', async () => {
  const [mine, theirs] = [await pass(), await pass()]
  const { id } = (await send(`Bearer ${mine}`, 'key-mine-1', { route: 'R01' })).json()
  expect(
    (await app.inject({ method: 'POST', url: `/v1/runs/${id}/cancel`, headers: { authorization: `Bearer ${theirs}` } })).statusCode,
  ).toBe(409)
  // The same key from someone else is a different lap, and does not show them the first one.
  expect((await send(`Bearer ${theirs}`, 'key-mine-1', { route: 'R01' })).json().id).not.toBe(id)
  expect(
    (await app.inject({ method: 'POST', url: `/v1/runs/${id}/cancel`, headers: { authorization: `Bearer ${mine}` } })).statusCode,
  ).toBe(200)
})

it('believes a claimed address only from a proxy of ours', async () => {
  const strict = await buildServer({
    store,
    addresses: () => null,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: null,
    limits: { sessionsPerHour: 1 },
  })
  const ask = (as: string) => strict.inject({ method: 'POST', url: '/v1/sessions', headers: { 'x-forwarded-for': as } })
  expect([(await ask('198.51.100.1')).statusCode, (await ask('198.51.100.2')).statusCode]).toEqual([201, 429])
  await strict.close()
})

it('tells visitors apart by the header of a hosting company, and by nothing else a visitor can write', async () => {
  const hosted = await buildServer({
    store,
    addresses: () => null,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: null,
    limits: { sessionsPerHour: 1 },
    visitorHeader: 'x-real-ip',
  })
  const ask = async (headers: Record<string, string>) => (await hosted.inject({ method: 'POST', url: '/v1/sessions', headers })).statusCode
  expect(await ask({ 'x-real-ip': '198.51.100.1' })).toBe(201)
  expect(await ask({ 'x-real-ip': '198.51.100.2' })).toBe(201)
  expect(await ask({ 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '203.0.113.9' })).toBe(429)
  // No address in it: then it is whoever is really on the line, once.
  expect([await ask({ 'x-real-ip': 'me' }), await ask({ 'x-real-ip': 'me too' })]).toEqual([201, 429])
  await hosted.close()
})

it('hangs up on a visitor who sends a request too slowly', async () => {
  expect(app.server.requestTimeout).toBe(30_000)
  expect(app.server.headersTimeout).toBeGreaterThan(0)
  // And an answer to one slow visitor never waits for another.
  const slow = request({
    port: (app.server.address() as AddressInfo).port,
    method: 'POST',
    path: '/v1/sessions',
    headers: { 'content-type': 'application/json', 'content-length': 100 },
  })
  slow.on('error', () => {})
  slow.write('{')
  expect((await app.inject('/v1/status')).statusCode).toBe(200)
  slow.destroy()
})
