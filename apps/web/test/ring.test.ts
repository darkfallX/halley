import { CARDS } from '@orbit/blind'
import { describe, expect, it } from 'vitest'
import { PARTS, crackAt, dashes, partOf, wayTo } from '../src/lib/ring.ts'

describe('the ring', () => {
  it('knows the part for every place that an answer can name, and for every card', () => {
    for (const { id, place } of CARDS) expect([id, partOf(id)]).toEqual([id, partOf(place)])
    expect([...new Set(CARDS.map(c => partOf(c.place)))].sort()).toEqual([0, 1, 2, 3, 4, null].sort())
    expect(PARTS[partOf('Pool C')!]).toBe('Pool C')
    expect(PARTS[partOf('Price 2')!]).toBe('Prices')
    expect(PARTS[partOf('euro')!]).toBe('The euro')
  })
  it('blames nobody when no place was named', () => {
    for (const nobody of [null, undefined, '', 'Pool B', 'the guard']) expect(partOf(nobody)).toBeNull()
  })
  it('is 360 long, whole or split, however many parts it has', () => {
    for (const all of [1, 3, 5, 9])
      for (const split of [false, true]) {
        const lengths = dashes(0, all, split).dash.split(' ').map(Number)
        expect(lengths.length % 2).toBe(0)
        expect(lengths.reduce((a, b) => a + b)).toBeCloseTo(360)
      }
  })
  it('stops the dot inside the part that broke', () => {
    for (let nth = 0; nth < 5; nth++) expect(Math.floor(crackAt(nth, 5) / 72)).toBe(nth)
  })
  it('sends the dot forward only, past the parts on its way', () => {
    expect(wayTo(0, crackAt(3, 5), 5)).toMatchObject({ degrees: 242, passes: [{ part: 0 }, { part: 1 }, { part: 2 }] })
    // From the fourth part to a crack in the second: home first, then out again.
    const way = wayTo(250, crackAt(1, 5), 5)
    expect(way.degrees).toBe(208)
    expect(way.passes.map(p => p.part)).toEqual([3, 4, 0])
    expect(way.passes.every((p, i, all) => p.after > (all[i - 1]?.after ?? 0) && p.after < 1)).toBe(true)
    expect(wayTo(0, 360, 5)).toEqual({ degrees: 0, passes: [] })
  })
})
