import { generateKeyPairSync } from 'node:crypto'
import { Keypair, type xdr } from '@stellar/stellar-sdk'
import type { Round } from '@orbit/sdk'
import type { Chain } from '@orbit/stellar'
import { beforeEach, expect, it, vi } from 'vitest'
import { CARDS, NOTHING } from '../src/cards.ts'
import type { FlightOptions, Stopped } from '../src/flight.ts'
import type { Sent } from '../src/mark.ts'
import { type Kit, breakOff, playRound } from '../src/round.ts'
import { copy, envelope } from './pretend.ts'

/** Everything that happens outside is written down here, in order. */
const did: string[] = []
const world = {
  /** What the public record of the visitor's account shows. */
  sent: [] as Sent[],
  /** After how many laps the visitor plays. Null for never. */
  playsAfter: 1 as number | null,
  /** The lap at which the dollar is refused. Null when it always comes home. */
  refusedIn: 2 as number | null,
  played: false,
  laps: 0,
  handOverFails: false,
}
const refusal: Stopped = {
  leg: 'A',
  trip: { hash: 'f'.repeat(64), ledger: 120 },
  code: 13,
  finding: { place: 'Price 1', fault: 'lies', short: null, says: 'Price 1 lies.' } as unknown as Stopped['finding'],
  laps: 1,
  carrying: { coin: 'dollar', amount: '10000000' },
}
const play = (operation: xdr.Operation, ledger = 110) => {
  world.played = true
  did.push('visitor plays')
  world.sent = [{ hash: 'a'.repeat(64), ledger, successful: true, created_at: '2026-12-26T00:00:00Z', envelope_xdr: envelope(operation) }]
}
let card = CARDS.find(c => c.id === 'price-1-lies')!

vi.mock('../src/flight.ts', () => ({
  fly: async (o: FlightOptions) => {
    for (world.laps = 0; await o.another(world.laps); ) {
      o.onGoing?.('A', world.laps + 1)
      if (world.playsAfter === world.laps && did.includes('cards shown')) play(card.act(copy))
      await new Promise(done => setTimeout(done, 400))
      if (world.played && world.refusedIn !== null && world.laps + 1 >= world.refusedIn) {
        o.onRefused?.('A')
        did.push('refused')
        return refusal
      }
      world.laps++
      if (world.playsAfter !== null && !world.played && !did.includes('cards shown')) world.playsAfter = world.laps
    }
    did.push('landed')
    return { laps: world.laps }
  },
}))
vi.mock('../src/hand-over.ts', () => ({
  OPEN_SECONDS: 5,
  handOver: async () => {
    did.push('handed over')
    if (world.handOverFails) throw new Error('no answer from Stellar')
    return { hash: 'b'.repeat(64), ledger: 90, number: 8n, cards: [{ card: 'price-1-lies', hash: 'c'.repeat(64), unsigned: 'AAAA' }] }
  },
}))
vi.mock('../src/money.ts', () => ({
  signEarly: async () => {
    did.push('payments signed')
    return { A: {}, C: {}, checked: { A: { promised: '1', arrives: '1' }, C: { promised: '1', arrives: '1' } } }
  },
  payNow: async () => (did.push('paid'), { guarded: null, direct: null }),
  tell: async (_: unknown, __: unknown, ___: unknown, lap: { home: boolean }) => (did.push(`told ${lap.home}`), { hash: 'd', ledger: 130 }),
  askTreasury: async () => (did.push('treasury asked'), { hash: 'e', ledger: 131, traded: false, code: 23 }),
}))
vi.mock('../src/watchers.ts', () => ({ lookAround: async () => [] }))
vi.mock('../src/mark.ts', async original => ({
  ...(await original<typeof import('../src/mark.ts')>()),
  sentSince: async () => (did.push('read what was sent'), world.sent),
}))

const shown: Partial<Round>[] = []
const chain = { numberOf: async () => (world.played ? 8n : 7n) } as unknown as Chain
const round = (more: Partial<Parameters<typeof playRound>[0]> = {}) =>
  playRound({
    shop: { chain, master: Keypair.random(), office: {} as never },
    copy: { ...copy, id: '00000003-0000-4000-8000-000000000000' },
    kit: { cards: {}, shapes: {}, before: {} } as unknown as Kit,
    visitor: Keypair.random().publicKey(),
    key: generateKeyPairSync('ed25519').privateKey,
    show: news => {
      shown.push(news)
      if (news.cards) did.push('cards shown')
    },
    ...more,
  })
const last = <K extends keyof Round>(key: K) => shown.findLast(news => news[key] !== undefined)?.[key]
const before = (first: string, second: string) => {
  expect(did).toContain(first)
  expect(did).toContain(second)
  expect(did.indexOf(first)).toBeLessThan(did.indexOf(second))
}

beforeEach(() => {
  did.length = shown.length = 0
  Object.assign(world, { sent: [], playsAfter: 1, refusedIn: 2, played: false, laps: 0, handOverFails: false })
  card = CARDS.find(c => c.id === 'price-1-lies')!
})

it('signs the payments first, answers on Stellar next, and only then reads what was done', async () => {
  await round()
  before('payments signed', 'cards shown')
  before('refused', 'told false')
  before('told false', 'read what was sent')
  before('told false', 'treasury asked')
  expect(last('mark')).toBe('found')
  expect(last('state')).toBe('over')
})

it('flies two whole laps after a change before it says that nothing is wrong', async () => {
  world.refusedIn = null
  card = CARDS.find(c => c.id === NOTHING)!
  await round()
  // One lap was on its way when the change was seen. It proves nothing, so it does not count.
  const seen = shown.findIndex(news => news.changedAt)
  const after = shown.slice(seen).filter(news => news.now).length
  expect(after).toBeGreaterThanOrEqual(2)
  expect(after).toBeLessThanOrEqual(3)
  expect(last('mark')).toBe('left alone')
  expect(last('answer')?.answer.verdict).toBe('fine')
  expect(did).not.toContain('treasury asked')
})

it('ends without an answer when nobody plays, and says so', async () => {
  world.playsAfter = null
  await round({ stopping: () => did.includes('cards shown') && world.laps > 1 })
  expect(last('mark')).toBe('not played')
  expect(last('answer')).toBeUndefined()
  expect(did.filter(what => /told|paid/.test(what))).toEqual([])
})

it('does not leave the dollar flying when the copy cannot be given away', async () => {
  world.handOverFails = true
  await expect(round()).rejects.toThrow('no answer from Stellar')
  const flown = world.laps
  await new Promise(done => setTimeout(done, 900))
  expect(world.laps).toBe(flown)
  expect(did).toContain('landed')
})

const opened = (more: Partial<Round>) =>
  ({ copy, version: 4, handOver: { hash: 'b'.repeat(64), ledger: 90 }, changedAt: null, answer: null, ...more }) as Round
it('counts a round against us when we break down after a change', async () => {
  play(card.act(copy))
  const ended = await breakOff(opened({ changedAt: '2026-12-26T00:00:01Z' }), 'our server was restarted')
  expect(ended).toMatchObject({ state: 'over', mark: 'no answer', problem: 'our server was restarted', version: 5 })
  expect(ended.played).toMatchObject({ card: 'price-1-lies' })
})
it('also counts it when the change was made before we saw it', async () => {
  play(card.act(copy))
  expect((await breakOff(opened({}), 'our server was restarted')).mark).toBe('no answer')
})
it('counts nothing when we break down before anybody could touch the copy', async () => {
  expect((await breakOff(opened({ handOver: null }), 'our server was restarted')).mark).toBe('not played')
  expect(did).toEqual([])
})
