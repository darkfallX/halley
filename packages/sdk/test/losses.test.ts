import { expect, it } from 'vitest'
import type { Mirror } from '../src/index.ts'
import { gone, waysToEuros } from '../src/losses.ts'

const THOUSAND = '10000000000'
const first = (venue: string, more: object) => ({
  venue,
  from: 'USDC',
  to: 'EURC',
  state: 'healthy',
  received: null,
  lossBps: null,
  ...more,
})
const lap = (route: string, stop: object, amount = THOUSAND) => ({ route, amount, stops: [stop] })
const mirror = (laps: object[], routes: object[] = []) => ({ latest: { laps }, routes }) as unknown as Mirror
const small = first('Soroswap USDC/EURC pool', { state: 'unsafe_under_policy', received: '8302640238', lossBps: 1116 })
const market = first('Stellar DEX', { received: '9363290881', lossBps: -19 })

it('puts the best way first and what we cannot tell last, and never counts a gain as a loss', () => {
  const blind = first('Aquarius USDC/EURC pool', { state: 'unknown' })
  const ways = waysToEuros(mirror([lap('R11', blind), lap('R03', small), lap('R02', market)]), THOUSAND)
  expect(ways.map(w => [w.name, w.arrives, w.lossBps])).toEqual([
    ["Stellar's own exchange", '9363290881', 0],
    ['The Soroswap pool', '8302640238', 1116],
    ['The Aquarius pool', null, null],
  ])
})
it('tells a way that refuses from one that we could not ask', () => {
  const [a, b] = [first('a', { state: 'unavailable' }), first('b', { state: 'stale' })]
  const ways = waysToEuros(mirror([lap('R1', a), lap('R2', b)]), THOUSAND)
  expect(ways.map(w => [w.name, w.refused])).toEqual([
    ['a', true],
    ['b', false],
  ])
})
it('leaves out other amounts and other coins, and takes over how long it has been so', () => {
  const watch = { route: 'R03', amount: THOUSAND, limit: true, hoursTooMuch: 24 }
  const loan = { ...market, venue: 'Blend', to: 'USDC' }
  const ways = waysToEuros(mirror([lap('R04', loan), lap('R02', market, '10000000'), lap('R03', small)], [watch]), THOUSAND)
  expect(ways).toMatchObject([{ route: 'R03', small: true, hours: 24 }])
  expect(waysToEuros(mirror([]), THOUSAND)).toEqual([])
})
it('says in dollars what is gone', () => {
  expect(gone(THOUSAND, 1116)).toBe('$112')
  expect(gone('1000000000', 126)).toBe('$1.26')
  expect(gone('100000000000', 5565)).toBe('$5,565')
})
