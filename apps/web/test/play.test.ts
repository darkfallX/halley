import { CARDS, CHEAT } from '@orbit/blind'
import type { Mark, Round } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { KINDS, WHICH, deed, verdict } from '../src/lib/play.ts'

const round = (mark: Mark | null, card = 'pool-c-pays-less', short: number | null = 1_100, says = 'Pool C pays less.') =>
  ({
    mark,
    problem: null,
    played: mark && { card, short, at: '2026-12-26T06:00:00.000Z' },
    answer: { answer: { says, at: '2026-12-26T06:00:10.000Z' } },
  }) as unknown as Round

it('offers every break that the server prepares, and no other', () => {
  const shown = KINDS.flatMap(([kind]) => WHICH[kind].map(([card]) => card))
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
    more: 'Checking it on Stellar.',
  })
  expect(verdict(round('found'), mine).fact).toBe('You made Pool C pay 11.00% less. Right. 10 seconds after the change.')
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
