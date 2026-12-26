import { Keypair } from '@stellar/stellar-sdk'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { Halley, type Round, type Rounds } from '@orbit/sdk'
import { buildServer } from '../src/server.ts'
import type { Shelf } from '../src/shelf.ts'

const id = '00000000-0000-4000-8000-000000000001'
const key = Keypair.random().publicKey()
let store: Store
let app: FastifyInstance
let shelf: { open: number; copies: number; taken: [string, boolean][]; asked: [string, number | undefined][] } | null

const pretend = {
  get open() {
    return shelf!.open
  },
  take: async (visitor: string, ours: boolean) => {
    shelf!.taken.push([visitor, ours])
    return shelf!.copies-- > 0 ? id : null
  },
  round: async (asked: string, after?: number) => {
    shelf!.asked.push([asked, after])
    return asked === id ? ({ id, version: 7, cards: [{ card: 'nothing', hash: '', unsigned: 'AAAA' }] } as Partial<Round>) : null
  },
  summary: async () => ({ ready: shelf!.copies }) as Partial<Rounds>,
} as unknown as Shelf

beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(async () => {
  await store.db.exec('truncate rounds')
  shelf = { open: 0, copies: 99, taken: [], asked: [] }
  app = await buildServer({
    store,
    addresses: () => null,
    wake: () => {},
    readyAccounts: () => 0,
    everyMinutes: 5,
    watchSeconds: 60,
    shelf: () => (shelf ? pretend : null),
    limits: { roundsPerHour: 3, roundsOpen: 2, roundsPerDay: 5, roundsMs: 0 },
  })
})
afterEach(() => app.close())
const take = (payload: object = { key }, headers = {}) => app.inject({ method: 'POST', url: '/v1/rounds', payload, headers })

it('hands out a copy to whoever sends a public key, and remembers which rounds are our own tests', async () => {
  expect(await take()).toMatchObject({ statusCode: 202 })
  expect((await take({ key, ours: true })).json()).toEqual({ id })
  expect(shelf!.taken).toEqual([
    [key, false],
    [key, true],
  ])
})

it('does not count the times when there was no copy to give', async () => {
  shelf!.copies = 0
  for (let i = 0; i < 5; i++) expect((await take()).json()).toMatchObject({ code: 'NONE_READY' })
  shelf!.copies = 99
  for (let i = 0; i < 3; i++) expect((await take()).statusCode).toBe(202)
  expect((await take()).json()).toMatchObject({ code: 'TOO_MANY_ROUNDS' })
})

it('never lets our own tests use up the turns of a visitor on the same line', async () => {
  for (let i = 0; i < 3; i++) expect((await take({ key, ours: true })).statusCode).toBe(202)
  expect((await take({ key, ours: true })).json()).toMatchObject({ code: 'TOO_MANY_ROUNDS' })
  expect((await take()).statusCode).toBe(202)
})

it('takes nothing but a real public key', async () => {
  const wrongEnd = key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A')
  for (const body of [{}, { key: 'G' }, { key: Keypair.random().secret() }, { key: wrongEnd }, { key, name: 'me' }, { key, ours: 'yes' }])
    expect((await take(body)).statusCode).toBe(400)
  expect(shelf!.taken).toEqual([])
})

it('says so when there is no copy left, or none at all here', async () => {
  shelf!.copies = 0
  expect(await take()).toMatchObject({ statusCode: 503 })
  expect((await take()).json()).toMatchObject({ code: 'NONE_READY' })
  shelf = null
  expect((await take()).statusCode).toBe(503)
  expect((await app.inject('/v1/rounds')).statusCode).toBe(503)
  expect((await app.inject(`/v1/rounds/${id}`)).statusCode).toBe(404)
})

it('stops one visitor, or a crowd, from using up all copies', async () => {
  for (let n = 0; n < 3; n++) expect((await take()).statusCode).toBe(202)
  expect((await take()).statusCode).toBe(429)
  expect(shelf!.taken).toHaveLength(3)
})
it('keeps the number of rounds at one time small', async () => {
  shelf!.open = 2
  expect((await take()).json()).toMatchObject({ code: 'BUSY' })
  shelf!.open = 1
  expect((await take()).statusCode).toBe(202)
})
it('keeps the number of rounds in one day small', async () => {
  for (let n = 1; n <= 5; n++) {
    await store.rounds.add(`00000000-0000-4000-8000-00000000000${n}`, {}, {})
    await store.rounds.take(false)
  }
  expect((await take()).json()).toMatchObject({ code: 'BUSY' })
})

it('lets other websites watch a round, and never start one', async () => {
  const headers = { origin: 'https://example.com' }
  expect((await app.inject({ url: '/v1/rounds', headers })).headers['access-control-allow-origin']).toBe('*')
  expect((await take({ key }, headers)).headers['access-control-allow-origin']).toBeUndefined()
})

it('works through our own client', async () => {
  await app.listen({ port: 0, host: '127.0.0.1' })
  const halley = new Halley(app.listeningOrigin)
  expect(await halley.takeCopy(key)).toEqual({ id })
  expect((await halley.round(id, { after: 6 })).cards).toHaveLength(1)
  expect((await halley.round(id, { cards: false })).cards).toBe(null)
  expect(shelf!.asked).toEqual([
    [id, 6],
    [id, 0],
  ])
  expect((await halley.rounds()).ready).toBe(98)
})
