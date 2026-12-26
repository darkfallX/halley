import { describe, expect, it } from 'vitest'
import { ROUND, SHORT_OF, breakAt, isRed, makeLaps } from '../src/sky/laps.ts'
import { returns } from '../src/sky/road.ts'
import { ROUTES, type Route } from '../src/sky/routes.ts'

const route: Route = ROUTES.break
const [a, c] = route.stops[0]!.gates!.map(g => g.by) as [number, number]
const FRAME = 1 / 60
/** Half of what a phone and a desktop show of the road. */
const VIEWS = [2.6, 5.5]

describe('the dollar on its rounds', () => {
  it('flies on for as long as the page wants, always forward and through both rings', () => {
    for (const half of VIEWS) {
      const laps = makeLaps()
      let [passed, flown] = ['', 0]
      for (let t = 0; t < 120; t += FRAME) {
        const was = laps.by
        laps.step(FRAME, null, half)
        const way = laps.by - was + (laps.by < was ? ROUND : 0)
        expect(way).toBeGreaterThan(0)
        expect(way).toBeLessThan(1)
        flown += way
        if (was < a && laps.by >= a) passed += 'A'
        if (was < c && laps.by >= c) passed += 'C'
        // The same road leads on to the Moon a little further back.
        expect(route.stops[0]!.far + laps.by).toBeGreaterThan(returns)
      }
      expect(passed).toMatch(/^C(AC){14,}A?$/)
      expect(flown / ROUND).toBeGreaterThan(14)
    }
  })
  it('stops gently in front of the right place, from wherever it is, and soon', () => {
    for (const half of VIEWS)
      for (const to of [a - SHORT_OF, c - SHORT_OF, breakAt(route, 0, 'sky')!.by - SHORT_OF, 0])
        for (let start = 0; start < 9; start += 0.37) {
          const laps = makeLaps()
          const fly = (where: number | null) => {
            const was = laps.by
            laps.step(FRAME, where, half)
            return (laps.by - was + (laps.by < was ? ROUND : 0)) / FRAME
          }
          let [seconds, there, before] = [0, 0, 0]
          for (let t = 0; t < start; t += FRAME) before = fly(null)
          do {
            const pace = fly(to)
            // Nobody may see it stand still from one moment to the next.
            if (Math.abs(laps.by) < half) expect(before - pace).toBeLessThan(0.3 * before + 0.1)
            before = pace
            seconds += FRAME
            if (laps.left! > 0.3) there = seconds
          } while (laps.left !== 0 && seconds < 20)
          expect(laps.by).toBe(to)
          expect(there).toBeLessThan(10)
        }
  })
  it('waits at its place until a page asks for more', () => {
    const laps = makeLaps()
    for (let i = 0; i < 100; i++) laps.step(FRAME, 0, 5)
    expect(laps.by).toBe(0)
  })
  it('stays where it stopped, and sets off again when asked', () => {
    const laps = makeLaps()
    for (let i = 0; i < 2_000; i++) laps.step(FRAME, a - SHORT_OF, 5)
    for (let i = 0; i < 2_000; i++) laps.step(FRAME, a - SHORT_OF, 5)
    expect(laps.by).toBe(a - SHORT_OF)
    for (let i = 0; i < 60; i++) laps.step(FRAME, null, 5)
    expect(laps.by).toBeGreaterThan(a)
  })
})

describe('where the road breaks', () => {
  it('blames the ring that the page names', () => {
    expect(breakAt(route, 0, 0)).toEqual({ stop: 0, by: a, ring: 0 })
    expect(breakAt(route, 0, 1)).toEqual({ stop: 0, by: c, ring: 1 })
  })
  it('blames no ring in open sky, and stops well between the two', () => {
    const { ring, by } = breakAt(route, 0, 'sky')!
    expect(ring).toBeNull()
    expect(by - SHORT_OF - a).toBeGreaterThan(1.7)
    expect(c - by).toBeGreaterThan(1.2)
  })
  it('still knows the ring that was made for it, for pages that name none', () => {
    expect(breakAt(route, 0, null)).toEqual({ stop: 0, by: c, ring: 1 })
    expect(breakAt(ROUTES.story, 0, null)).toEqual({ stop: 6, by: c, ring: 1 })
    expect(breakAt(ROUTES.size, 1, null)).toMatchObject({ stop: 0, ring: 0 })
    expect(breakAt(ROUTES.lap, 1, null)).toBeNull()
  })
  it('turns only that ring red, and none for a stop in open sky', () => {
    const red = (at: number | 'sky' | null, is = { stopped: true, close: true, blocked: false }) =>
      [0, 1].filter(nth => isRed({ stop: 0, nth }, breakAt(route, 0, at), is))
    expect([red(0), red(1), red('sky'), red(null)]).toEqual([[0], [1], [], [1]])
    expect(isRed({ stop: 1, nth: 0 }, breakAt(route, 0, 0), { stopped: true, close: true, blocked: false })).toBe(false)
    // While the dollar is still flying, and before it is near, every ring is white.
    expect(red(0, { stopped: true, close: false, blocked: false })).toEqual([])
    expect(red(0, { stopped: false, close: true, blocked: false })).toEqual([])
    expect(red(null, { stopped: false, close: true, blocked: true })).toEqual([1])
  })
  it('leaves everything whole when there is no such ring', () => {
    expect(breakAt(route, 0, 5)).toBeNull()
  })
})
