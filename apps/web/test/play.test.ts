import { CARDS, CHEAT } from '@orbit/blind'
import type { Mark, Round } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { partOf } from '../src/lib/ring.ts'
import { BREAKS, cheats, deed, headline, ringOf, verdict } from '../src/lib/play.ts'

const round = (mark: Mark | null, card = 'pool-c-pays-less', short: number | null = 1_100, says = 'Pool C pays less.') =>
  ({
    mark,
    problem: null,
    played: mark && { card, short, at: '2026-12-26T06:00:00.000Z' },
    answer: { answer: { says, at: '2026-12-26T06:00:10.000Z' } },
  }) as unknown as Round

it('offers every break that the server prepares, and no other', () => {
  const shown = BREAKS.flatMap(({ ways }) => ways.map(([card]) => card))
  expect([...shown].sort()).toEqual(CARDS.map(c => c.id).sort())
  for (const card of shown) expect(deed(card, 500)).toMatch(/^[a-z][^_]+$/)
  // The slider starts where the server's own cheats do.
  expect(CHEAT.usual).toBe(1_000)
})
it('names what the visitor did before Stellar has confirmed it, and does not call it right yet', () => {
  const mine = { card: 'pool-c-pays-less', cheat: 1_100, hash: '', ledger: 0 }
  expect(verdict(round(null), mine)).toEqual({
    title: 'Pool C pays less.',
    fact: 'You made Pool C pay 11.00% less.',
    more: '',
  })
  expect(verdict(round('found'), mine).fact).toBe('You made Pool C pay 11.00% less. Halley got it right, 10 seconds after the change.')
  expect(verdict(round('found'), null).fact).toContain('Somebody made Pool C pay')
})
it('puts a wrong answer first, and never hides it', () => {
  for (const mark of ['missed', 'wrong', 'false alarm', 'unsure'] as const) {
    const { title, more } = verdict(round(mark), null)
    expect(title).toBe('Somebody fooled it.')
    expect(more).toContain('counts as wrong')
  }
  expect(verdict({ ...round('no answer'), answer: null, problem: 'Our server stopped.' }, null)).toMatchObject({
    title: 'Our own fault.',
    fact: 'Our server stopped.',
  })
})
it('says that a tiny cheat got past us, as we said beforehand', () => {
  const { title, more } = verdict(round('missed', 'pool-a-pays-less', 30, 'Nothing is wrong.'), null)
  expect(title).toBe('It got past us.')
  expect(more).toContain('beforehand')
})
it('claims nothing for a round that does not count', () => {
  expect(verdict(round('set aside'), null).fact).toBe('This round does not count.')
  expect(verdict({ ...round(null), answer: null, mark: 'not played' }, null).title).toBe('Nobody broke it.')
})
it('asks how much only for a pool that pays less', () => {
  expect(CARDS.map(c => c.id).filter(cheats)).toEqual(CARDS.filter(c => c.fault === 'pays less').map(c => c.id))
})
it('shows each break on its own part of the ring', () => {
  for (const [nth, { ways }] of BREAKS.entries()) for (const [card] of ways) expect(partOf(card)).toBe(nth < 5 ? nth : null)
})
it('makes one large sentence of an answer, and keeps the rest', () => {
  expect(headline('Price 1 is wrong. It says 1.05, while Price 2 and the pools say 1.00.')).toEqual([
    'Price 1 is wrong.',
    'It says 1.05, while Price 2 and the pools say 1.00.',
  ])
  expect(headline('Pool A pays 41.67% less than it says. It promised 0.993 euro.')[0]).toBe('Pool A pays 41.67% less than it says.')
  expect(headline('We cannot tell what it is.')).toEqual(['We cannot tell what it is.', ''])
})
it('breaks the ring where Halley says, and where it really broke once Halley was wrong', () => {
  const said = (place: string | null, verdict: string, mark: Mark | null = null, card = 'pool-c-empty') =>
    ringOf({
      ...round(mark, card),
      state: mark ? 'over' : 'answered',
      answer: { answer: { place, verdict } },
    } as unknown as Round)
  expect(said('Price 2', 'stopped')).toEqual({ at: 0, broken: 0 })
  expect(said('Pool C', 'stopped', 'found')).toEqual({ at: 0, broken: 3 })
  expect(said('Pool A', 'stopped', 'wrong')).toEqual({ at: 0, broken: 3 })
  expect(said(null, 'fine', 'missed')).toEqual({ at: 0, broken: 3 })
  expect(said(null, 'fine', 'left alone', 'nothing')).toEqual({ at: 5, broken: null })
  expect(said('Pool A', 'stopped', 'false alarm', 'nothing').broken).toBeNull()
  // Nobody is blamed when Halley could not tell.
  expect(said(null, 'unsure')).toEqual({ at: 'lost', broken: null })
})
it('lets the dollar fly from the change until it is refused', () => {
  const now = (more: object) =>
    ringOf({ state: 'looking', mark: null, answer: null, played: null, changedAt: null, refusedAt: null, ...more } as unknown as Round)
  expect(now({}).at).toBe(0)
  expect(now({ changedAt: 'x' }).at).toBe('round')
  expect(now({ changedAt: 'x', refusedAt: 'y' }).at).toBe('lost')
})
