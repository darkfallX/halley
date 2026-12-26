import type { Mirror, Observation, PaperState } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { notes, reasonOf, sight, verdict, watched } from '../src/lib/watching.ts'

const now = Date.parse('2026-12-25T13:26:00Z')
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1_000).toISOString()
/** What the server says, with one state for each of the three ways we watch. */
const mirror = (states: PaperState[], more: Partial<Mirror> = {}, secondsAgo = 40) => {
  const laps = states.map((state, i) => ({ route: `R0${i + 2}`, name: 'x', amount: '10000000', state }))
  const routes = laps.map(l => ({ ...l, now: l.state, confirmed: 'good' }))
  return { latest: { at: at(secondsAgo), laps }, current: true, lastSight: at(secondsAgo), routes, ...more } as unknown as Mirror
}
const three = (state: PaperState) => [state, state, state]

it('says what we watch and how old the last look is, and never "fine" while we see nothing', () => {
  expect(watched(mirror(three('healthy')), 0, now)).toBe('No open problem on the 3 ways we watch on the real network. Looked 40 s ago.')
  const blind = mirror(three('unknown'), { lastSight: at(130) })
  for (const m of [blind, { ...blind, current: false }]) {
    expect(watched(m, 0, now)).toBe(
      'We cannot see the real network right now, so we cannot say if the 3 ways we watch there are fine. Looked 40 s ago, and could tell nothing. We last could 2 min ago.',
    )
  }
  expect(watched(mirror(['unknown', 'stale', 'unavailable']), 0, now)).toMatch(/^We can judge only 1 of the 3 ways/)
  expect(watched(mirror(three('healthy')), 1, now)).toBe('We watch 3 ways on the real network. Looked 40 s ago.')
  expect(watched(mirror([], { latest: null, routes: [] }), 0, now)).toMatch(/^No look at the real network yet/)
})

it('does not say "no open problem" about an amount that would stop, when it cannot say if that is new', () => {
  const m = mirror(['healthy', 'unavailable', 'unavailable'])
  const [ten, hundred] = [
    { route: 'R02', amount: '100000000', limit: null },
    { route: 'R02', amount: '1000000000', limit: null },
  ]
  const routes = m.routes.map((r, i) => ({ ...r, ...[{}, ten, hundred][i] }))
  expect(watched({ ...m, routes }, 0, now)).toBe(
    'We watch 1 ways on the real network. $10 and $100 would not get home by "x". We cannot say yet if that is new. Looked 40 s ago.',
  )
})

it('tells an old look from a new one that saw nothing', () => {
  expect(sight(mirror(three('healthy'), { current: false }, 700), now)).toBe('Looked 11 min ago, which is too old to rely on.')
  expect(sight(mirror(three('unknown'), { lastSight: null }), now)).toBe('Looked 40 s ago, and could tell nothing.')
  expect(sight(mirror([], { lastSight: null }), now)).toBe('Looked 40 s ago, and could tell nothing.')
})

it('shows changed code and what went wrong in a look, each once', () => {
  const lap = (route: string, state: PaperState, why: string | null, more = {}) => ({
    route,
    name: route,
    state,
    why,
    lossBps: null,
    stoppedAt: null,
    ...more,
  })
  const look = {
    changedCode: ['soroswapRouter'],
    archived: ['blendPool'],
    problems: ['nobody answered'],
    laps: [
      lap('R02', 'unknown', 'nobody answered'),
      lap('R03', 'unknown', 'no agreed price', { stoppedAt: 'Soroswap' }),
      lap('R03', 'unknown', 'no agreed price', { stoppedAt: 'Soroswap' }),
      lap('R04', 'degraded', 'borrowing is off', { lossBps: 1 }),
      lap('R04', 'unavailable', 'it is frozen', { stoppedAt: 'Blend' }), // the table says this one
    ],
  } as unknown as Observation
  expect(notes(look)).toEqual([
    "Soroswap's router has new code that we have not checked",
    "part of Blend's pool is in Stellar's archive. The next trade brings it back, and pays a little for that",
    'Soroswap: no agreed price',
    'R04: borrowing is off',
    'this look had a problem: nobody answered',
  ])
})

it('gives the reason of an incident with the look that shows it, and admits when none was kept', () => {
  const first = { at: at(120), observation: 'aa', stoppedAt: 'Stellar DEX', reason: 'below_floor', why: 'it would lose 3.37%' }
  const last = { ...first, at: at(60), observation: 'bb', why: 'it would lose 3.41%' }
  const reason = (detail: object, network: 'mainnet' | 'testnet' | 'halley' = 'mainnet') => reasonOf({ network, detail: { ...detail } })
  expect(reason({ ...last, first })).toEqual({ text: 'it would lose 3.37%, at Stellar DEX', look: 'aa' })
  expect(reason({ ...last, stoppedAt: 'Soroswap', reason: 'no_depth', why: 'nobody is offering this trade', first })).toEqual({
    text: 'it would lose 3.37%, at Stellar DEX. Last seen at 13:25:00 UTC: nobody is offering this trade, at Soroswap',
    look: 'aa',
  })
  expect(reason({ ...last, first: null })).toEqual({ text: 'it would lose 3.41%, at Stellar DEX', look: 'bb' })
  // From before we kept it. That digest is of a good look, so it proves nothing.
  expect(reason({ why: null, observation: 'cc' })).toEqual({ text: 'We did not keep the reason', look: null })
  expect(reason({ why: 'nobody answered us' }, 'halley')).toEqual({ text: 'nobody answered us', look: null })
  expect([reason({ lastLook: at(60), why: null }, 'halley'), reason({ run: 'r' }, 'testnet')]).toEqual([null, null])
})

it('tells a loss from a way that is always too small, and from an offer we do not trust', () => {
  expect(verdict({ state: 'unsafe_under_policy', reason: 'below_floor' })).toBe('Would lose too much')
  expect(verdict({ state: 'unsafe_under_policy', reason: 'below_floor' }, true)).toBe('Too small for this size')
  expect(verdict({ state: 'unsafe_under_policy', reason: 'too_good' }, true)).toBe('We would not trust it')
  expect(verdict({ state: 'healthy', reason: null }, true)).toBe('Would come home')
  expect(verdict({ state: 'unknown', reason: 'no_answer' }, true)).toBe('Cannot tell')
})

it('says that Stellar itself stopped, when it did, and not that we are blind', () => {
  const m = mirror(three('unknown'))
  const stopped = { ...m, latest: { ...m.latest!, stopped: { ledger: 1, closedAt: '2026-12-25T13:20:05Z' } } }
  const said = 'Looked 40 s ago. Stellar itself has closed no ledger since 13:20:05 UTC, so nothing can move there.'
  expect([sight(stopped, now), watched(stopped, 1, now)]).toEqual([said, said])
})
